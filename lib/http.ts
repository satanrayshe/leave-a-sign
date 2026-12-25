import { AsyncLocalStorage } from "node:async_hooks";
import { hashIp } from "./ids";
import { BudgetError } from "./budget";
import { LimitError } from "./limits";
import { StorageDown } from "./store/types";
import { ctx, HttpError, type Ctx } from "./service";
import { SignSpeakError } from "./signspeak";

const json = (body: unknown, status = 200, rev?: number) => Response.json(body, { status, headers: { "Cache-Control": "no-store", ...(rev ? { "x-rev": String(rev) } : {}) } });

/** The request being answered, so its answer can carry the desk revision it read or wrote. */
const current = new AsyncLocalStorage<{ c?: Ctx }>();

export function contextFor(req: Request): Ctx {
  // Vercel sets x-vercel-forwarded-for itself, so a visitor cannot pick their own address to dodge the daily count.
  const ip = (req.headers.get("x-vercel-forwarded-for") ?? req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "local";
  // A GET is a page asking again; it may be answered from a copy a few seconds old. Anything that changes data reads afresh.
  // The page says the newest desk revision it has seen (x-rev), and is never answered from an older copy.
  const c: Ctx = { ...ctx(hashIp(ip), new URL(req.url).origin), maxAgeMs: req.method === "GET" ? 5000 : 1000, minRev: Number(req.headers.get("x-rev")) || 0 };
  const holder = current.getStore();
  if (holder) holder.c = c;
  return c;
}

/** Runs a handler and turns every known failure into a message a person can act on. */
export async function respond(fn: () => Promise<unknown>): Promise<Response> {
  const holder: { c?: Ctx } = {};
  try {
    return json(await current.run(holder, fn), 200, holder.c?.rev);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    if (e instanceof LimitError) return json({ error: e.message, limit: e.kind }, 429);
    if (e instanceof BudgetError) return json({ error: e.message, limit: "credit" }, 429);
    if (e instanceof StorageDown) return json({ error: "Recordings cannot be saved right now: this demo's storage is not available. The sample messages still work.", storage: "off" }, 503);
    if (e instanceof SignSpeakError) {
      if (e.code === "insufficient_credits" || e.code === "quota_exceeded") return json({ error: "This demo has used up its Sign-Speak credit. The sample messages still work.", limit: "credit" }, 429);
      if (e.code === "replay_mode") return json({ error: e.message }, 403);
      if (e.status === 429 || e.status === 503) return json({ error: "Sign-Speak is busy right now. Please try again in a moment." }, 503);
      console.error("sign-speak error", e.status, e.code, e.requestId);
      return json({ error: `Sign-Speak could not do that (${e.code}).` }, 502);
    }
    console.error(e);
    return json({ error: "Something went wrong on our side. Please try again." }, 500);
  }
}

export async function body<T>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    throw new HttpError(400, "The request was not valid JSON.");
  }
}
