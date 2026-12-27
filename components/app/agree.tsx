"use client";

import { useSyncExternalStore } from "react";
import { AGREED_KEY, createAgreedStore } from "@/lib/agreed";
import { SIGN_SPEAK_EULA, SIGN_SPEAK_PRIVACY } from "@/lib/terms";
import { cn } from "@/lib/utils";

type AgreedStore = ReturnType<typeof createAgreedStore>;
let store: AgreedStore | null = null;
/** One store per page, made in the browser on first use. */
function agreedStore(): AgreedStore {
  if (!store) {
    let storage: Storage | null = null;
    try {
      storage = window.localStorage;
    } catch {
      /* storage refused */
    }
    store = createAgreedStore(storage);
    const s = store;
    window.addEventListener("storage", (e) => {
      if (e.key === null || e.key === AGREED_KEY) s.refresh();
    });
  }
  return store;
}
const subscribe = (fn: () => void) => agreedStore().subscribe(fn);
const snapshot = () => agreedStore().get();
const serverSnapshot = () => false;

/** Remembers on this device that the visitor agreed, so they are asked once. Every box on the page shares it. */
export function useAgreed(): [boolean, (v: boolean) => void] {
  const agreed = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  return [agreed, (v: boolean) => agreedStore().set(v)];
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
