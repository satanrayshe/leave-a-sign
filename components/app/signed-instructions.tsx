"use client";

import { useEffect, useRef, useState } from "react";
import { Play } from "lucide-react";
import { INSTRUCTIONS, INSTRUCTIONS_LABEL } from "@/lib/instructions";
import { cn } from "@/lib/utils";

/**
 * The instructions in ASL. One player and one button per instruction; the English is on
 * every button, so it is readable whether or not a clip is played. Nothing plays until it
 * is asked for, and the clips have no sound track.
 */
export function SignedInstructions({ className }: { className?: string }) {
  const [current, setCurrent] = useState(0);
  const [plays, setPlays] = useState(0);
  const video = useRef<HTMLVideoElement>(null);
  const item = INSTRUCTIONS[current];

  const asked = useRef(false);

  // A clip plays only after its button is pressed, never when the page opens.
  useEffect(() => {
    const v = video.current;
    if (!v || !asked.current) return;
    v.load();
    v.play().catch(() => {});
  }, [current, plays]);

  const choose = (i: number) => {
    asked.current = true;
    setCurrent(i);
    setPlays((n) => n + 1);
  };

  return (
    <section className={cn("rounded-2xl border bg-card p-3", className)} aria-labelledby="asl-h">
      <h2 id="asl-h" className="px-1 text-base font-semibold">
        Instructions in ASL
      </h2>
      <p className="px-1 text-sm text-muted-foreground">{INSTRUCTIONS_LABEL}</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-[15rem_1fr] sm:items-start">
        <video
          ref={video}
          src={item.video}
          poster={item.poster}
          muted
          playsInline
          controls
          preload="none"
          className="aspect-[43/32] w-full rounded-xl bg-foreground object-contain"
          aria-label={`${item.title}, signed in ASL by an avatar. In English: ${item.text}`}
        />
        <ol className="grid gap-2">
          {INSTRUCTIONS.map((x, i) => (
            <li key={x.id}>
              <button
                type="button"
                onClick={() => choose(i)}
                aria-pressed={i === current}
                className={cn(
                  "flex w-full items-start gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors duration-[var(--t-press)]",
                  i === current ? "border-teal bg-teal-wash" : "border-line hover:bg-muted",
                )}
              >
                <Play aria-hidden className="mt-1 size-4 shrink-0 text-teal-ink" />
                <span>
                  <span className="block text-sm font-semibold">{x.title}</span>
                  <span className="block leading-snug">{x.text}</span>
                </span>
              </button>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
