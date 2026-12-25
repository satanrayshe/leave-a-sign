import { endsMidSentence } from "./postprocess";

/**
 * The gate decides what happens to a translation before anyone relies on it.
 *
 *   clear   - nothing looks wrong. The signer still sees it before it is sent.
 *   check   - something is doubtful. Both the signer and the desk are told what.
 *   resign  - there is nothing usable. Ask for a new recording, with advice.
 *
 * Thresholds were fixed after the first eval pass and are reported in eval/RESULTS.md.
 */
export type Verdict = "clear" | "check" | "resign";

export type ReasonCode =
  | "nothing_recognized"
  | "job_failed"
  | "low_confidence"
  | "medium_confidence"
  | "no_confidence"
  | "partial_coverage"
  | "ends_mid_sentence"
  | "second_opinion";

export interface Reason {
  code: ReasonCode;
  /** Plain words for the signer and for staff. */
  message: string;
}

export interface GateInput {
  status: "completed" | "failed";
  text: string | null;
  confidence: number | null;
  /** Length of the recording in seconds, when known. */
  durationSec?: number | null;
  segments: Array<{ start: number; end: number }>;
  /** True when an earlier attempt failed and this result came from the retry on another model. */
  secondOpinion?: boolean;
}

export interface GateResult {
  verdict: Verdict;
  reasons: Reason[];
  /** Share of the recording that the translated segments cover, 0 to 1. */
  coverage: number | null;
}

export const GATE = {
  /** Below this the result is not shown as a message at all. */
  lowConfidence: 0.6,
  /** Below this the result is marked "please check". IRIS 5 scores are relative, not calibrated. */
  clearConfidence: 0.9,
  /** Segments must span at least this share of the recording. */
  minCoverage: 0.5,
  /** Coverage is only meaningful on clips longer than this. */
  coverageMinDuration: 4,
} as const;

export function coverageOf(segments: Array<{ start: number; end: number }>, durationSec?: number | null): number | null {
  if (!durationSec || durationSec <= 0 || segments.length === 0) return null;
  const first = Math.min(...segments.map((s) => s.start));
  const last = Math.max(...segments.map((s) => s.end));
  return Math.max(0, Math.min(1, (last - first) / durationSec));
}

export function gate(input: GateInput): GateResult {
  const reasons: Reason[] = [];
  const text = (input.text ?? "").trim();
  const coverage = coverageOf(input.segments, input.durationSec);

  if (input.status === "failed") {
    return { verdict: "resign", coverage, reasons: [{ code: "job_failed", message: "The video could not be processed." }] };
  }
  if (!text) {
    return { verdict: "resign", coverage, reasons: [{ code: "nothing_recognized", message: "No signing was recognized in this video." }] };
  }

  if (input.confidence === null) {
    reasons.push({ code: "no_confidence", message: "The model gave no confidence score for this translation." });
  } else if (input.confidence < GATE.lowConfidence) {
    reasons.push({ code: "low_confidence", message: "The model is unsure about this translation." });
  } else if (input.confidence < GATE.clearConfidence) {
    reasons.push({ code: "medium_confidence", message: "The model is less sure than usual. Some details may be wrong." });
  }

  if (coverage !== null && (input.durationSec ?? 0) >= GATE.coverageMinDuration && coverage < GATE.minCoverage) {
    reasons.push({ code: "partial_coverage", message: "Only a small part of the video was translated." });
  }
  if (input.secondOpinion) {
    reasons.push({ code: "second_opinion", message: "The first attempt failed. This is a second model's reading of the same video." });
  }
  if (endsMidSentence(text)) {
    reasons.push({ code: "ends_mid_sentence", message: "The last sentence looks cut off." });
  }

  return { verdict: reasons.length ? "check" : "clear", reasons, coverage };
}
