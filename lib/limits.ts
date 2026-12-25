/**
 * Per-visitor fairness. Every billable call is counted first, so one visitor cannot use
 * the whole day's allowance. The spending cap itself is in budget.ts.
 * Counts live in one small document per UTC day, changed with a versioned write, so two
 * calls at the same moment are both counted.
 */
import { mutate, type Store } from "./store/types";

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

/** One document per UTC day: how often each kind of paid call was used, by whom, and for which jobs. */
type Ledger = Partial<Record<Billable, { all: number; by: Record<string, number>; jobs?: Record<string, 1> }>>;
const ledgerPath = (now: number) => `ledger/${day(now)}.json`;

export async function usageToday(store: Store, kind: Billable, visitor: string, now = Date.now(), maxAgeMs = 0) {
  const used = (await store.read<Ledger>(ledgerPath(now), maxAgeMs))?.value[kind];
  return { everyone: used?.all ?? 0, visitor: used?.by[visitor] ?? 0 };
}

/** Throws LimitError when the allowance is used up, otherwise records one use. */
export async function spend(store: Store, kind: Billable, visitor: string, now = Date.now(), job?: string): Promise<void> {
  await mutate<Ledger>(store, ledgerPath(now), (ledger) => {
    const all = ledger ?? {};
    const used = (all[kind] ??= { all: 0, by: {} });
    // A use that names its job is counted once, however many pages poll that job or retry it.
    if (job && used.jobs?.[job]) return null;
    if ((used.by[visitor] ?? 0) >= LIMITS.perVisitorPerDay[kind]) throw new LimitError(kind, "visitor");
    if (used.all >= LIMITS.everyonePerDay[kind]) throw new LimitError(kind, "everyone");
    used.all += 1;
    used.by[visitor] = (used.by[visitor] ?? 0) + 1;
    if (job) (used.jobs ??= {})[job] = 1;
    return all;
  });
}
