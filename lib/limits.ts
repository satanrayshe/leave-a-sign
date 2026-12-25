/**
 * Per-visitor fairness. Every billable call is counted first, so one visitor cannot use
 * the whole day's allowance. The spending cap itself is in budget.ts.
 * Counts live in the store as empty marker files whose names carry the facts, so a
 * check is one listing and no reads.
 */
import { randomId } from "./ids";
import type { Store } from "./store/types";

export type Billable = "translate" | "generate" | "desk";

const num = (v: string | undefined, fallback: number) => (v && Number.isFinite(Number(v)) ? Number(v) : fallback);

export const LIMITS = {
  /** Largest recording accepted, in bytes. */
  maxUploadBytes: num(process.env.MAX_UPLOAD_MB, 20) * 1024 * 1024,
  /** The recorder stops by itself after this many seconds. */
  maxRecordSeconds: 45,
  perVisitorPerDay: { translate: num(process.env.VISITOR_TRANSLATIONS_PER_DAY, 8), generate: num(process.env.VISITOR_GENERATIONS_PER_DAY, 8), desk: 40 },
  everyonePerDay: { translate: num(process.env.TOTAL_TRANSLATIONS_PER_DAY, 40), generate: num(process.env.TOTAL_GENERATIONS_PER_DAY, 40), desk: 1000 },
} as const;

export class LimitError extends Error {
  scope: "visitor" | "everyone";
  kind: Billable;
  constructor(kind: Billable, scope: "visitor" | "everyone") {
    const what = kind === "translate" ? "translations" : kind === "generate" ? "ASL reply videos" : "new desks";
    const still = kind === "desk" ? "A desk you opened earlier still works: use Return to your desk." : "The sample messages still work, and the allowance resets at midnight UTC.";
    super(scope === "visitor" ? `You have used today's allowance of ${what} on this demo. ${still}` : `This demo has used today's shared allowance of ${what}. ${still}`);
    this.name = "LimitError";
    this.scope = scope;
    this.kind = kind;
  }
}

const day = (now: number) => new Date(now).toISOString().slice(0, 10);

export async function usageToday(store: Store, kind: Billable, visitor: string, now = Date.now()) {
  const paths = await store.list(`ledger/${day(now)}/${kind}/`);
  return { everyone: paths.length, visitor: paths.filter((p) => p.includes(`-${visitor}-`)).length };
}

/** Throws LimitError when the allowance is used up, otherwise records one use. */
export async function spend(store: Store, kind: Billable, visitor: string, now = Date.now(), job?: string): Promise<void> {
  // A use that names its job is written to one fixed place, so two pages polling the same
  // job, or a retry after a failed call, count it once.
  const marker = job ? `ledger/${day(now)}/${kind}/job-${job}-${visitor}-once.json` : null;
  if (marker && (await store.getJson(marker)) !== null) return;
  const used = await usageToday(store, kind, visitor, now);
  if (used.visitor >= LIMITS.perVisitorPerDay[kind]) throw new LimitError(kind, "visitor");
  if (used.everyone >= LIMITS.everyonePerDay[kind]) throw new LimitError(kind, "everyone");
  await store.putJson(marker ?? `ledger/${day(now)}/${kind}/${now}-${visitor}-${randomId(6)}.json`, 1);
}
