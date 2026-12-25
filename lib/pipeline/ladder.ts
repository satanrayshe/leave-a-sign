/**
 * What to do when a model does not return a translation.
 *
 * We measured two ideas on the eval clips (eval/RESULTS.md) and kept one:
 *
 * - A job that FAILS is retried once on another IRIS 5 tier. Failures can be transient.
 * - A job that returns NOTHING is not retried on another model. Every IRIS 5 tier returned
 *   nothing for the same clips, and the older slr.4.md produced text for four of them, two
 *   of which were invented sentences. Silence is the safer answer, so the signer is asked
 *   to record again instead.
 */
export const RETRY_MODEL = "iris.5.gaze";
export const FALLBACK_RETRY_MODEL = "iris.5.glance";
export const MAX_ATTEMPTS = 2;

export type AttemptOutcome = "running" | "ok" | "empty" | "failed";

/** Failures that say something about the file itself. Another model would fail the same way. */
const ABOUT_THE_FILE = new Set(["unsupported_media", "invalid_media", "media_too_long", "media_unreadable", "media_too_large", "invalid_parameter", "replay_mode"]);

/** The model to try next, or null when there is nothing more to try. */
export function nextModel(preferred: string, attempts: Array<{ model: string; outcome: AttemptOutcome; error?: { code: string } }>): string | null {
  if (attempts.length === 0) return preferred;
  if (attempts.length >= MAX_ATTEMPTS) return null;
  const last = attempts[attempts.length - 1];
  if (last.outcome !== "failed") return null;
  if (last.error && ABOUT_THE_FILE.has(last.error.code)) return null;
  return last.model === RETRY_MODEL ? FALLBACK_RETRY_MODEL : RETRY_MODEL;
}
