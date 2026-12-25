import { contextFor, respond } from "@/lib/http";
import { isId } from "@/lib/ids";
import { BUDGET, dailyAllowance, spentCredits } from "@/lib/budget";
import { LIMITS, usageToday } from "@/lib/limits";
import { HttpError, isReplay, requireDesk } from "@/lib/service";

type Params = { params: Promise<{ deskId: string }> };

/** Today's allowance on this demo, plus the account's Sign-Speak quota. */
export async function GET(req: Request, { params }: Params) {
  return respond(async () => {
    const { deskId } = await params;
    if (!isId(deskId)) throw new HttpError(404, "This desk does not exist.");
    const c = contextFor(req);
    await requireDesk(c, deskId);
    const [translate, generate, usage] = await Promise.all([
      usageToday(c.store, "translate", c.visitor, c.now(), 30_000),
      usageToday(c.store, "generate", c.visitor, c.now(), 30_000),
      c.api.getUsage(c.now() / 1000 - 30 * 86400).catch(() => null),
    ]);
    const spent = isReplay() ? null : await spentCredits(c.api, c.now()).catch(() => null);
    return {
      replay: isReplay(),
      you: { translate: translate.visitor, generate: generate.visitor, limits: LIMITS.perVisitorPerDay },
      everyone: { translate: translate.everyone, generate: generate.everyone, limits: LIMITS.everyonePerDay },
      credits: spent ? { today: spent.today, total: spent.total, dailyLimit: dailyAllowance(spent, c.now()), totalLimit: BUDGET.totalCredits } : null,
      quota: usage ? { usedSeconds: usage.quota.input_seconds.used_seconds, limitSeconds: usage.quota.input_seconds.limit_seconds, period: usage.quota.period } : null,
    };
  });
}
