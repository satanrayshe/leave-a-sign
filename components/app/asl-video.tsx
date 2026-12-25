"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import { cn } from "@/lib/utils";

interface GenState {
  status: string;
  url: string | null;
  seconds: number | null;
  error: string | null;
}

/**
 * A signing-avatar video made by Sign-Speak. It is generated in the background, so this
 * shows a placeholder in the video's shape until it is ready, then swaps it in.
 */
export function AslVideo({ genId, className, autoPlay = false, label = "Reply in ASL" }: { genId: string; className?: string; autoPlay?: boolean; label?: string }) {
  const [state, setState] = useState<GenState | null>(null);

  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const next = await api<GenState>(`/api/generations/${genId}`);
        if (stop) return;
        setState(next);
        if (next.status === "queued" || next.status === "in_progress") timer = setTimeout(tick, 2500);
      } catch (e) {
        if (!stop) setState({ status: "failed", url: null, seconds: null, error: e instanceof Error ? e.message : "The video could not be loaded." });
      }
    };
    tick();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [genId]);

  const ready = state?.status === "completed" && state.url;
  const failed = state && !ready && state.status !== "queued" && state.status !== "in_progress";

  return (
    <figure className={cn("w-full max-w-[21rem]", className)}>
      <div className="relative aspect-[4/3] overflow-hidden rounded-lg bg-muted ring-1 ring-teal/50">
        {ready ? (
          <video key={state.url} src={state.url ?? undefined} controls playsInline muted loop autoPlay={autoPlay} className="pop h-full w-full object-contain bg-foreground" aria-label={label} />
        ) : failed ? (
          <div className="flex h-full items-center justify-center p-4 text-center text-sm text-muted-foreground">{state.error ?? "The ASL video could not be made. The text reply was still sent."}</div>
        ) : (
          <div className="shimmer flex h-full items-end p-3" role="status">
            <span className="rounded bg-card/90 px-2 py-1 text-xs font-medium text-teal-ink">Sign-Speak is signing this…</span>
          </div>
        )}
      </div>
      <figcaption className="mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground">
        <span aria-hidden className="size-1.5 rounded-full bg-teal" />
        {label} · signing avatar by Sign-Speak
      </figcaption>
    </figure>
  );
}
