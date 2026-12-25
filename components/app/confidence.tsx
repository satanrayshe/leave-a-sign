import { GATE } from "@/lib/pipeline/gate";
import { cn } from "@/lib/utils";

/**
 * IRIS 5 gives one relative score per video. It is shown as a band, with the number,
 * and with words: colour is never the only signal.
 */
export function confidenceBand(confidence: number | null | undefined): { label: string; tone: "ok" | "flag" | "stop" | "none" } {
  if (confidence === null || confidence === undefined) return { label: "No score", tone: "none" };
  if (confidence >= GATE.clearConfidence) return { label: "High", tone: "ok" };
  if (confidence >= GATE.lowConfidence) return { label: "Medium", tone: "flag" };
  return { label: "Low", tone: "stop" };
}

const TONE = {
  ok: "bg-ok",
  flag: "bg-flag-ink",
  stop: "bg-stop",
  none: "bg-muted-foreground",
} as const;

export function Confidence({ value, className }: { value: number | null | undefined; className?: string }) {
  const band = confidenceBand(value);
  const pct = value === null || value === undefined ? null : Math.round(value * 100);
  return (
    <span className={cn("inline-flex items-center gap-2 text-sm", className)} title="Relative score from IRIS 5 for the whole video. Not a probability.">
      <span aria-hidden className="relative h-1.5 w-14 overflow-hidden rounded-full bg-line">
        <span className={cn("absolute inset-y-0 left-0 rounded-full", TONE[band.tone])} style={{ width: `${pct ?? 0}%` }} />
      </span>
      <span className="tabular whitespace-nowrap">
        <span className="font-medium">{band.label}</span>
        {pct !== null && <span className="text-muted-foreground"> {pct}%</span>}
        <span className="sr-only"> model confidence</span>
      </span>
    </span>
  );
}
