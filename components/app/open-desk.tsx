"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import { toast } from "sonner";
import { Agree, useAgreed } from "@/components/app/agree";
import { api } from "@/lib/client";
import { cn } from "@/lib/utils";

/** Opens a private demo desk. While it is being made, the button shows the progress. */
export function OpenDesk({ className }: { className?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [existing, setExisting] = useState<string | null>(null);
  const [agreed, setAgreed] = useAgreed();

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("las:desk") ?? "null") as { deskId?: string } | null;
      if (saved?.deskId) setExisting(saved.deskId);
    } catch {
      /* private mode */
    }
  }, []);

  const open = async () => {
    setBusy(true);
    try {
      const { deskId } = await api<{ deskId: string }>("/api/desks", { method: "POST", body: { agreed: true } });
      router.push(`/desk/${deskId}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not open a desk. Please try again.");
      setBusy(false);
    }
  };

  return (
    <div className={cn("flex flex-wrap items-center gap-x-5 gap-y-3", className)}>
      <Agree agreed={agreed} onChange={setAgreed} what="Videos and replies on a desk are sent to Sign-Speak to be translated." className="w-full max-w-xl text-sm" />
      <button type="button" onClick={open} disabled={busy || !agreed} className="relative inline-flex h-14 items-center gap-3 overflow-hidden rounded-xl bg-primary px-6 text-lg font-semibold text-primary-foreground transition-[filter,transform] duration-[var(--t-press)] hover:brightness-110 active:scale-[0.98] disabled:opacity-90">
        {busy && <span aria-hidden className="absolute inset-y-0 left-0 w-full origin-left animate-[fill_2.4s_var(--ease-out-soft)_forwards] bg-teal/45" />}
        <span className="relative">{busy ? "Setting up your desk…" : "Open a demo desk"}</span>
        <ArrowRight aria-hidden className="relative size-5" />
      </button>
      {existing && !busy && (
        <Link href={`/desk/${existing}`} className="font-medium underline underline-offset-4">
          Return to your desk
        </Link>
      )}
    </div>
  );
}
