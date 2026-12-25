"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * A button that must be held to act, for things that cannot be undone.
 * Works with a pointer and with the keyboard (hold Space or Enter).
 * Releasing early cancels; the fill shows how long is left.
 */
export function HoldButton({ onConfirm, children, holdMs = 1300, className, disabled }: { onConfirm: () => void; children: React.ReactNode; holdMs?: number; className?: string; disabled?: boolean }) {
  const [holding, setHolding] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fired = useRef(false);

  const cancel = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setHolding(false);
  }, []);

  const start = useCallback(() => {
    if (disabled || timer.current) return;
    fired.current = false;
    setHolding(true);
    timer.current = setTimeout(() => {
      fired.current = true;
      timer.current = null;
      setHolding(false);
      onConfirm();
    }, holdMs);
  }, [disabled, holdMs, onConfirm]);

  useEffect(() => cancel, [cancel]);

  const isKey = (e: React.KeyboardEvent) => e.key === " " || e.key === "Enter";

  return (
    <button
      type="button"
      disabled={disabled}
      aria-describedby="hold-hint"
      onPointerDown={(e) => {
        if (e.button === 0) start();
      }}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      onPointerCancel={cancel}
      onKeyDown={(e) => {
        if (isKey(e) && !e.repeat) {
          e.preventDefault();
          start();
        }
      }}
      onKeyUp={(e) => isKey(e) && cancel()}
      onBlur={cancel}
      onContextMenu={(e) => e.preventDefault()}
      className={cn(
        "relative inline-flex h-9 select-none items-center justify-center gap-1.5 overflow-hidden rounded-lg border border-stop/40 bg-card px-3 text-sm font-medium text-stop transition-colors duration-[var(--t-press)] hover:bg-stop-wash disabled:opacity-50",
        className,
      )}
    >
      <span
        aria-hidden
        className="absolute inset-0 origin-left bg-stop/20"
        style={{ transform: holding ? "scaleX(1)" : "scaleX(0)", transition: holding ? `transform ${holdMs}ms linear` : "transform 160ms ease-out" }}
      />
      <span className="relative inline-flex items-center gap-1.5">{children}</span>
      <span id="hold-hint" className="sr-only">
        Press and hold to confirm.
      </span>
      <span aria-live="polite" className="sr-only">
        {holding ? "Keep holding to confirm" : ""}
      </span>
    </button>
  );
}
