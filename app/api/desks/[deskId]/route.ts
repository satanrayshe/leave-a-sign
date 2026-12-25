import { updateDesk } from "@/lib/desk";
import { body, contextFor, respond } from "@/lib/http";
import { isId } from "@/lib/ids";
import { HttpError, isReplay, listThreads, mediaUrl, requireDesk } from "@/lib/service";

type Params = { params: Promise<{ deskId: string }> };

export async function GET(req: Request, { params }: Params) {
  return respond(async () => {
    const { deskId } = await params;
    if (!isId(deskId)) throw new HttpError(404, "This desk does not exist.");
    const c = contextFor(req);
    const desk = await requireDesk(c, deskId);
    const threads = (await listThreads(c, desk)).filter((t) => t.stage === "sent");
    return {
      desk,
      replay: isReplay(),
      storage: c.store.degraded?.() ? "temporary" : "ok",
      threads: await Promise.all(threads.map(async (t) => ({ ...t, mediaUrl: await mediaUrl(c, t) }))),
    };
  });
}

export async function PATCH(req: Request, { params }: Params) {
  return respond(async () => {
    const { deskId } = await params;
    if (!isId(deskId)) throw new HttpError(404, "This desk does not exist.");
    const c = contextFor(req);
    await requireDesk(c, deskId);
    await updateDesk(c.store, deskId, await body(req));
    return { desk: await requireDesk(c, deskId) };
  });
}
