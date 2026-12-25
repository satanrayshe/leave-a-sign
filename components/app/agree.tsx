"use client";

import { useEffect, useState } from "react";
import { SIGN_SPEAK_EULA, SIGN_SPEAK_PRIVACY } from "@/lib/terms";
import { cn } from "@/lib/utils";

const KEY = "las:agreed";

/** Remembers on this device that the visitor agreed, so they are asked once. */
export function useAgreed(): [boolean, (v: boolean) => void] {
  const [agreed, setAgreed] = useState(false);
  useEffect(() => {
    try {
      setAgreed(localStorage.getItem(KEY) === "1");
    } catch {
      /* private mode */
    }
  }, []);
  const set = (v: boolean) => {
    setAgreed(v);
    try {
      if (v) localStorage.setItem(KEY, "1");
      else localStorage.removeItem(KEY);
    } catch {
      /* private mode */
    }
  };
  return [agreed, set];
}

/** The agreement Sign-Speak asks of everyone whose video or text goes through its API. */
export function Agree({ agreed, onChange, what, className }: { agreed: boolean; onChange: (v: boolean) => void; what: string; className?: string }) {
  return (
    <label className={cn("flex cursor-pointer items-start gap-3 rounded-xl border bg-card px-4 py-3 text-base", agreed ? "border-line" : "border-primary", className)}>
      <input type="checkbox" checked={agreed} onChange={(e) => onChange(e.target.checked)} className="mt-1 size-5 shrink-0 accent-[var(--primary)]" />
      <span>
        I agree to Sign-Speak&apos;s{" "}
        <a href={SIGN_SPEAK_EULA} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-4">
          End User License Agreement
        </a>{" "}
        and{" "}
        <a href={SIGN_SPEAK_PRIVACY} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-4">
          Privacy Policy
        </a>
        . {what}{" "}
        <a href="/about" className="underline underline-offset-4">
          How this demo handles it
        </a>
        .
      </span>
    </label>
  );
}
