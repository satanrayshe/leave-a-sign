"use client";

import { useEffect, useRef } from "react";

/**
 * A silent looping clip that plays by itself only for visitors who have not asked their
 * system for reduced motion. It always has controls, so it can be paused.
 */
export function QuietVideo({ src, label, className }: { src: string; label: string; className?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    v.play().catch(() => {});
  }, []);
  return <video ref={ref} src={src} muted loop playsInline controls preload="metadata" className={className} aria-label={label} />;
}
