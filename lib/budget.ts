/**
 * The demo runs on a fixed prepaid Sign-Speak credit. Before every billable call the
 * server asks Sign-Speak's own usage endpoint how much has been spent, and refuses new
 * live work once today's or the overall allowance is used. Counting requests alone is
 * not enough, because what a call costs depends on the model and the length of the video.
 */
import type { SignSpeak } from "./signspeak";

const num = (v: string | undefined, fallback: number) => (v && Number.isFinite(Number(v)) ? Number(v) : fallback);

export const BUDGET = {
  /** Credits the account may spend in any 30 days, across evaluation runs and the demo. */
  totalCredits: num(process.env.BUDGET_TOTAL_CREDITS, 96),
  /** The most the demo may spend per UTC day. */
  dailyCredits: num(process.env.BUDGET_DAILY_CREDITS, 4),
  /** The demo has to last until this day (UTC). What is left is spread over the days that remain. */
  until: Date.parse(process.env.BUDGET_UNTIL ?? "2027-01-06T00:00:00Z"),
};

/**
 * Today's allowance: the daily cap, or less when the credit left has to be shared over
 * the days remaining, so a busy day cannot use up the days after it.
 */
export function dailyAllowance(spent: Spent, now: number): number {
  const leftAtMidnight = Math.max(0, BUDGET.totalCredits - (spent.total - spent.today));
  const daysLeft = Math.max(1, Math.ceil((BUDGET.until - now) / 86_400_000));
  return Math.min(BUDGET.dailyCredits, leftAtMidnight / daysLeft);
}

export class BudgetError extends Error {
  scope: "day" | "total";
  constructor(scope: "day" | "total") {
    super(
      scope === "day"
        ? "This demo has used today's allowance of live Sign-Speak calls. The sample messages still work, and the allowance resets at midnight UTC."
        : "This demo has used up its Sign-Speak credit. The sample messages still work.",
    );
    this.name = "BudgetError";
    this.scope = scope;
  }
}

export interface Spent {
  total: number;
  today: number;
}

let cache: { at: number; api: SignSpeak; spent: Spent } | null = null;
const CACHE_MS = 30_000;

/** Credits spent in the last 30 days and since midnight UTC, from Sign-Speak's usage report. */
export async function spentCredits(api: SignSpeak, now: number): Promise<Spent> {
  if (cache && cache.api === api && now - cache.at < CACHE_MS && now >= cache.at) return cache.spent;
  const report = await api.getUsage(now / 1000 - 30 * 86400);
  const midnight = Math.floor(now / 86_400_000) * 86400;
  let total = 0;
  let today = 0;
  for (const row of report.data) {
    const credits = typeof row.credits === "number" ? row.credits : 0;
    total += credits;
    if (typeof row.start_time === "number" && row.start_time >= midnight) today += credits;
  }
  const spent = { total, today };
  cache = { at: now, api, spent };
  return spent;
}

/** Throws BudgetError when no more live calls should be made. */
export async function assertBudget(api: SignSpeak, now: number): Promise<void> {
  const spent = await spentCredits(api, now);
  if (spent.total >= BUDGET.totalCredits) throw new BudgetError("total");
  if (spent.today >= dailyAllowance(spent, now)) throw new BudgetError("day");
}
