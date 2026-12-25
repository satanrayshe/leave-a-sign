"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import { Check, ChevronLeft, Copy, Download, ExternalLink, Gauge, Hand, QrCode, RotateCcw, Search, Settings2, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ThreadPane } from "@/components/app/thread-pane";
import { api, ApiProblem, download, steadyLink, timeAgo } from "@/lib/client";
import { AVATARS, MODELS, type Desk as DeskT } from "@/lib/desk";
import { toCsv } from "@/lib/export";
import { useWatch } from "@/lib/watch";
import { TOPIC_LABEL } from "@/lib/pipeline/triage";
import type { DeskThread } from "@/lib/service";
import { cn } from "@/lib/utils";

type Filter = "attention" | "all" | "closed";

interface DeskData {
  desk: DeskT;
  replay: boolean;
  /** "temporary" while the store is refusing requests and this desk lives in memory only. */
  storage?: "ok" | "temporary";
  threads: DeskThread[];
}

const steady = (t: DeskThread): DeskThread => ({ ...t, mediaUrl: steadyLink(t.id, t.mediaUrl) });

interface Usage {
  replay: boolean;
  you: { translate: number; generate: number; limits: { translate: number; generate: number } };
  everyone: { translate: number; generate: number; limits: { translate: number; generate: number } };
  credits: { today: number; total: number; dailyLimit: number; totalLimit: number } | null;
  quota: { usedSeconds: number; limitSeconds: number | null; period: string } | null;
}

/** A message needs a person when it is new, flagged, urgent, or unanswered. */
const needsAttention = (t: DeskThread) => t.status === "new" || t.status === "open";

export function Desk({ deskId }: { deskId: string }) {
  const [data, setData] = useState<DeskData | null>(null);
  const [missing, setMissing] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("attention");
  const [query, setQuery] = useState("");
  const [dialog, setDialog] = useState<"share" | "settings" | "usage" | null>(null);

  // New messages arrive whenever a customer sends one, so the desk asks on a schedule that slows down and then stops.
  const { paused, checkNow } = useWatch(deskId, async (live) => {
    try {
      const next = await api<DeskData>(`/api/desks/${deskId}`);
      if (!live()) return { sig: "", wait: null };
      setData({ ...next, threads: next.threads.map(steady) });
      setProblem(null);
      // A temporary desk is not worth remembering, and must not replace the link to a real one.
      if (next.storage !== "temporary") {
        try {
          localStorage.setItem("las:desk", JSON.stringify({ deskId, lineId: next.desk.lineId }));
        } catch {
          /* private mode */
        }
      }
      // The video links are signed afresh each time, so they are left out of what counts as a change.
      return { sig: JSON.stringify(next.threads.map((t) => ({ ...t, mediaUrl: "" }))), wait: "slow" };
    } catch (e) {
      if (live() && e instanceof ApiProblem && e.status === 404) {
        setMissing(e.message);
        return { sig: "", wait: null };
      }
      // Storage that is not answering may answer later: say so and keep trying on the slow schedule.
      if (live() && e instanceof ApiProblem && e.status === 503) setProblem(e.message);
      throw e;
    }
  });

  const threads = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.threads ?? [])
      .filter((t) => (filter === "all" ? true : filter === "closed" ? t.status === "closed" : needsAttention(t)))
      .filter((t) => !q || `${t.message} ${t.from.name} ${TOPIC_LABEL[t.triage.topic]} ${t.triage.department}`.toLowerCase().includes(q))
      .sort((a, b) => {
        const rank = (t: DeskThread) => (t.triage.urgency === "emergency" ? 0 : t.triage.urgency === "today" ? 1 : 2);
        return rank(a) - rank(b) || (b.sent?.at ?? b.createdAt) - (a.sent?.at ?? a.createdAt);
      });
  }, [data, filter, query]);

  const current = data?.threads.find((t) => t.id === selected) ?? null;
  const counts = useMemo(() => ({ attention: (data?.threads ?? []).filter(needsAttention).length, all: data?.threads.length ?? 0, closed: (data?.threads ?? []).filter((t) => t.status === "closed").length }), [data]);

  // A newly opened message starts at its top, where any warning is.
  const paneRef = useRef<HTMLElement>(null);
  useEffect(() => {
    paneRef.current?.scrollTo({ top: 0 });
  }, [selected]);

  const replaceThread = (t: DeskThread) => {
    setData((d) => (d ? { ...d, threads: d.threads.map((x) => (x.id === t.id ? steady(t) : x)) } : d));
    // Someone is working at the desk again.
    if (paused) checkNow();
  };
  const removeThread = (id: string) => {
    setData((d) => (d ? { ...d, threads: d.threads.filter((x) => x.id !== id) } : d));
    setSelected(null);
  };

  const exportCsv = () => {
    if (!data) return;
    download(
      `${data.desk.name.replace(/\W+/g, "-").toLowerCase()}-messages.csv`,
      toCsv(
        data.threads.map((t) => ({
          received: new Date(t.sent?.at ?? t.createdAt).toISOString(),
          from: t.from.name,
          status: t.status,
          urgency: t.triage.urgency,
          topic: TOPIC_LABEL[t.triage.topic],
          department: t.triage.department,
          confidence: t.translation?.confidence ?? "",
          check: t.gate?.verdict ?? "",
          message: t.message,
          replies: t.replies.map((r) => r.text).join(" | "),
        })),
      ),
      "text/csv",
    );
  };

  if (missing) {
    return (
      <main id="main" className="mx-auto max-w-md flex-1 px-6 py-24 text-center">
        <h1 className="text-2xl font-bold">This desk does not exist</h1>
        <p className="mt-2 text-muted-foreground">{missing} Demo desks are private to the link they were opened with.</p>
        <Button asChild className="mt-5 h-11 px-5 text-base">
          <Link href="/">Open a new demo desk</Link>
        </Button>
      </main>
    );
  }

  if (!data && problem) {
    return (
      <main id="main" className="mx-auto max-w-md flex-1 px-6 py-24 text-center">
        <h1 className="text-2xl font-bold">This desk cannot be opened right now</h1>
        <p className="mt-2 text-muted-foreground" role="status">
          {problem}
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-3">
          <Button className="h-11 px-5 text-base" onClick={checkNow}>
            <RotateCcw aria-hidden /> Try again
          </Button>
          <Button asChild variant="outline" className="h-11 bg-card px-5 text-base">
            <Link href="/">Home page</Link>
          </Button>
        </div>
      </main>
    );
  }

  const lineUrl = data && typeof window !== "undefined" ? `${window.location.origin}/to/${data.desk.lineId}` : "";

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b bg-card px-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <Link href="/" aria-label="Leave a Sign home" className="flex size-8 shrink-0 items-center justify-center rounded-md bg-teal text-foreground">
            <Hand aria-hidden className="size-4.5" />
          </Link>
          <div className="min-w-0 leading-tight">
            <p className="truncate font-semibold">{data?.desk.name ?? <span className="shimmer inline-block h-4 w-36 rounded" />}</p>
            <p className="text-xs text-muted-foreground">Signed-message desk</p>
          </div>
        </div>
        <nav className="flex items-center gap-1.5" aria-label="Desk tools">
          <Button variant="default" className="h-9 px-3" onClick={() => setDialog("share")}>
            <QrCode aria-hidden /> <span className="max-sm:sr-only">Customer link</span>
          </Button>
          <Button variant="outline" className="h-9 bg-card px-3" onClick={exportCsv} disabled={!data}>
            <Download aria-hidden /> <span className="max-md:sr-only">Export CSV</span>
          </Button>
          <Button variant="outline" className="h-9 bg-card px-3" onClick={() => setDialog("usage")}>
            <Gauge aria-hidden /> <span className="max-md:sr-only">Usage</span>
          </Button>
          <Button variant="outline" className="h-9 bg-card px-3" onClick={() => setDialog("settings")}>
            <Settings2 aria-hidden /> <span className="max-md:sr-only">Settings</span>
          </Button>
        </nav>
      </header>

      {data?.storage === "temporary" && (
        <p className="flex items-center justify-center gap-2 border-b border-flag bg-flag-wash px-4 py-1.5 text-center text-sm text-flag-ink" role="status">
          <TriangleAlert aria-hidden className="size-4 shrink-0" />
          This demo&apos;s storage is not available right now, so this is a temporary desk: the sample messages work, from recordings that ship with the site, new videos cannot be saved, and nothing here is kept.
        </p>
      )}
      {paused && (
        <p className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b bg-muted px-4 py-1.5 text-center text-sm" role="status">
          Nothing has changed for ten minutes, so this page has stopped looking for new messages.
          <Button variant="outline" className="h-8 bg-card px-3" onClick={checkNow}>
            <RotateCcw aria-hidden /> Check for new messages
          </Button>
        </p>
      )}
      {data?.replay && (
        <p className="flex items-center justify-center gap-2 border-b border-flag bg-flag-wash px-4 py-1.5 text-center text-sm text-flag-ink" role="status">
          <TriangleAlert aria-hidden className="size-4 shrink-0" />
          Replay mode: no Sign-Speak key is set, so sample clips answer with recorded IRIS 5 responses and uploads are not translated.
        </p>
      )}

      <div className="flex min-h-0 flex-1">
        {/* ---- message list ---- */}
        <aside className={cn("flex w-full shrink-0 flex-col border-r bg-card md:w-[22.5rem]", current && "max-md:hidden")} aria-label="Messages">
          <div className="space-y-2.5 border-b p-3">
            <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1" role="tablist" aria-label="Filter messages">
              {(["attention", "all", "closed"] as const).map((f) => (
                <button
                  key={f}
                  role="tab"
                  aria-selected={filter === f}
                  onClick={() => setFilter(f)}
                  className={cn("tabular rounded-md px-2 py-1.5 text-sm font-medium transition-colors duration-[var(--t-press)]", filter === f ? "bg-card text-foreground shadow-[0px_2px_3px_-1px_rgba(0,0,0,0.1),0px_1px_0px_0px_rgba(25,28,33,0.02),0px_0px_0px_1px_rgba(25,28,33,0.08)]" : "text-muted-foreground hover:text-foreground")}
                >
                  {f === "attention" ? "To do" : f === "all" ? "All" : "Closed"} <span className="text-muted-foreground">{counts[f]}</span>
                </button>
              ))}
            </div>
            <div className="relative">
              <Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Label htmlFor="search" className="sr-only">
                Search messages
              </Label>
              <Input id="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search messages" className="h-9 bg-background pl-8" />
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            {!data ? (
              <ul aria-hidden>
                {[0, 1, 2, 3].map((i) => (
                  <li key={i} className="space-y-2 border-b border-line p-4">
                    <div className="shimmer h-4 w-1/3 rounded" />
                    <div className="shimmer h-4 w-full rounded" />
                    <div className="shimmer h-4 w-2/3 rounded" />
                  </li>
                ))}
              </ul>
            ) : threads.length === 0 ? (
              <div className="p-6 text-center">
                <p className="font-semibold">{query ? "Nothing matches that search" : filter === "attention" ? "Nothing is waiting" : "No messages here yet"}</p>
                <p className="mt-1 text-sm text-muted-foreground">{query ? "Try a different word." : "Share your customer link, or open it yourself to sign a test message."}</p>
                {!query && (
                  <Button variant="outline" className="mt-3 bg-card" onClick={() => setDialog("share")}>
                    <QrCode aria-hidden /> Show the customer link
                  </Button>
                )}
              </div>
            ) : (
              <ul>
                {threads.map((t, i) => (
                  <ThreadRow key={t.id} t={t} active={t.id === selected} onOpen={() => setSelected(t.id)} delay={Math.min(i, 6) * 45} />
                ))}
              </ul>
            )}
          </div>
        </aside>

        {/* ---- one message ---- */}
        <main id="main" ref={paneRef} className={cn("min-w-0 flex-1 overflow-y-auto", !current && "max-md:hidden")}>
          {current && data ? (
            <>
              <button type="button" onClick={() => setSelected(null)} className="flex h-11 w-full items-center gap-1 border-b bg-card px-3 text-sm font-medium md:hidden">
                <ChevronLeft aria-hidden className="size-4" /> All messages
              </button>
              <ThreadPane key={current.id} deskId={deskId} desk={data.desk} thread={current} replay={data.replay} onChange={replaceThread} onDeleted={() => removeThread(current.id)} />
            </>
          ) : (
            <div className="flex h-full items-center justify-center p-8">
              <div className="max-w-sm text-center">
                <p className="text-lg font-semibold">Pick a message to read it</p>
                <p className="mt-1 text-muted-foreground">Each one has the signer&apos;s video, the English from IRIS 5, and anything you should check before acting on it.</p>
              </div>
            </div>
          )}
        </main>
      </div>

      {data && <ShareDialog open={dialog === "share"} onClose={() => setDialog(null)} url={lineUrl} name={data.desk.name} />}
      {data && <SettingsDialog open={dialog === "settings"} onClose={() => setDialog(null)} desk={data.desk} onSaved={(desk) => setData((d) => (d ? { ...d, desk } : d))} />}
      <UsageDialog open={dialog === "usage"} onClose={() => setDialog(null)} deskId={deskId} />
    </div>
  );
}

function ThreadRow({ t, active, onOpen, delay }: { t: DeskThread; active: boolean; onOpen: () => void; delay: number }) {
  const flagged = t.gate?.verdict !== "clear";
  return (
    <li className="enter border-b border-line" style={{ animationDelay: `${delay}ms` }}>
      <button type="button" onClick={onOpen} aria-current={active ? "true" : undefined} className={cn("relative block w-full px-4 py-3 text-left transition-colors duration-[var(--t-press)] hover:bg-muted", active && "bg-teal-wash hover:bg-teal-wash")}>
        {active && <span aria-hidden className="absolute inset-y-0 left-0 w-1 bg-teal" />}
        <span className="flex items-baseline justify-between gap-2">
          <span className={cn("truncate", t.status === "new" ? "font-bold" : "font-medium")}>
            {t.status === "new" && <span className="sr-only">New: </span>}
            {t.from.name || "Unnamed signer"}
          </span>
          <span className="tabular shrink-0 text-xs text-muted-foreground">{timeAgo(t.sent?.at ?? t.createdAt)}</span>
        </span>
        <span className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">{t.message || "(video only, not translated)"}</span>
        <span className="mt-2 flex flex-wrap items-center gap-1.5 text-xs font-medium">
          {t.triage.urgency !== "routine" && <span className={cn("rounded px-1.5 py-0.5", t.triage.urgency === "emergency" ? "bg-stop text-white" : "bg-flag text-flag-ink")}>{t.triage.urgency === "emergency" ? "Emergency" : "Today"}</span>}
          {flagged && (
            <span className="inline-flex items-center gap-1 rounded border border-flag bg-flag-wash px-1.5 py-0.5 text-flag-ink">
              <TriangleAlert aria-hidden className="size-3" /> Check
            </span>
          )}
          <span className="rounded bg-muted px-1.5 py-0.5 text-muted-foreground">{TOPIC_LABEL[t.triage.topic]}</span>
          {t.status === "replied" && (
            <span className="inline-flex items-center gap-1 text-ok">
              <Check aria-hidden className="size-3" /> Replied
            </span>
          )}
          {t.status === "closed" && <span className="text-muted-foreground">Closed</span>}
          {t.source === "sample" && <span className="text-muted-foreground">Sample</span>}
        </span>
      </button>
    </li>
  );
}

function ShareDialog({ open, onClose, url, name }: { open: boolean; onClose: () => void; url: string; name: string }) {
  const [qr, setQr] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (open && url) QRCode.toDataURL(url, { margin: 1, width: 360, color: { dark: "#16264a", light: "#ffffff" } }).then(setQr, () => setQr(""));
  }, [open, url]);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>The link your customers sign to</DialogTitle>
          <DialogDescription>Put it on your website, your door or your appointment cards. Anyone who opens it can sign a message to {name}.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
          {qr ? <img src={qr} alt="QR code for the customer link" width={150} height={150} className="pop rounded-lg border" /> : <div className="shimmer size-[150px] rounded-lg" />}
          <div className="min-w-0 flex-1 space-y-2">
            <p className="tabular break-all rounded-md bg-muted px-2.5 py-2 font-mono text-sm">{url}</p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                className="bg-card"
                onClick={async () => {
                  await navigator.clipboard.writeText(url).catch(() => {});
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1800);
                }}
              >
                {copied ? <Check aria-hidden /> : <Copy aria-hidden />} {copied ? "Copied" : "Copy link"}
              </Button>
              <Button asChild>
                <a href={url} target="_blank" rel="noreferrer">
                  <ExternalLink aria-hidden /> Open as a customer
                </a>
              </Button>
            </div>
            <p className="text-sm text-muted-foreground">Scan the code with a phone to sign a message with its camera.</p>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function SettingsDialog({ open, onClose, desk, onSaved }: { open: boolean; onClose: () => void; desk: DeskT; onSaved: (d: DeskT) => void }) {
  const [name, setName] = useState(desk.name);
  const [vocabulary, setVocabulary] = useState(desk.vocabulary);
  const [model, setModel] = useState(desk.model);
  const [avatar, setAvatar] = useState(desk.avatar);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (open) {
      setName(desk.name);
      setVocabulary(desk.vocabulary);
      setModel(desk.model);
      setAvatar(desk.avatar);
    }
  }, [open, desk]);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Desk settings</DialogTitle>
          <DialogDescription>These apply to new messages.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setSaving(true);
            try {
              const res = await api<{ desk: DeskT }>(`/api/desks/${desk.deskId}`, { method: "PATCH", body: { name, vocabulary, model, avatar } });
              onSaved(res.desk);
              toast.success("Settings saved");
              onClose();
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "Could not save.");
            } finally {
              setSaving(false);
            }
          }}
        >
          <div>
            <Label htmlFor="desk-name">Name customers see</Label>
            <Input id="desk-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} className="mt-1.5 bg-background" />
          </div>
          <div>
            <Label htmlFor="desk-vocab">Names and terms you use</Label>
            <Textarea id="desk-vocab" value={vocabulary} onChange={(e) => setVocabulary(e.target.value)} maxLength={400} rows={3} placeholder="Dr. Okafor, Dr. Lindqvist, metformin, MyChart, Maple Street" className="mt-1.5 bg-background" />
            <p className="mt-1 text-sm text-muted-foreground">Sent to IRIS 5 as a hint with every video, so fingerspelled names are more likely to come out right.</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="desk-model">Recognition model</Label>
              <Select value={model} onValueChange={setModel}>
                <SelectTrigger id="desk-model" className="mt-1.5 w-full bg-background">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MODELS.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.label} · {m.note}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="desk-avatar">Signer for ASL replies</Label>
              <Select value={avatar} onValueChange={setAvatar}>
                <SelectTrigger id="desk-avatar" className="mt-1.5 w-full bg-background">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {AVATARS.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      {a.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" className="bg-card" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : "Save settings"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Meter({ label, used, limit, digits = 0 }: { label: string; used: number; limit: number | null; digits?: number }) {
  const fraction = limit ? Math.min(1, used / limit) : 0;
  return (
    <div>
      <p className="flex justify-between text-sm">
        <span>{label}</span>
        <span className="tabular text-muted-foreground">
          {used.toFixed(digits)} {limit ? `of ${Math.round(limit)}` : ""}
        </span>
      </p>
      <div className="mt-1 h-2 overflow-hidden rounded-full bg-muted" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={limit ?? undefined} aria-valuenow={Math.round(used)}>
        <div className={cn("h-full rounded-full", fraction > 0.85 ? "bg-stop" : "bg-teal")} style={{ width: `${fraction * 100}%` }} />
      </div>
    </div>
  );
}

function UsageDialog({ open, onClose, deskId }: { open: boolean; onClose: () => void; deskId: string }) {
  const [usage, setUsage] = useState<Usage | null>(null);
  useEffect(() => {
    if (!open) return;
    setUsage(null);
    api<Usage>(`/api/desks/${deskId}/usage`).then(setUsage, () => {});
  }, [open, deskId]);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Usage</DialogTitle>
          <DialogDescription>Every live translation and every ASL video is a paid Sign-Speak call. Before each one, this demo asks Sign-Speak how much has been spent and stops at a daily allowance. Sample messages use recorded responses and cost nothing.</DialogDescription>
        </DialogHeader>
        {!usage ? (
          <div className="space-y-4" aria-hidden>
            <div className="shimmer h-9 rounded" />
            <div className="shimmer h-9 rounded" />
            <div className="shimmer h-9 rounded" />
          </div>
        ) : (
          <div className="enter space-y-4">
            {usage.credits && <Meter label="Sign-Speak credits spent today" used={usage.credits.today} limit={usage.credits.dailyLimit} digits={2} />}
            {usage.credits && <Meter label="Credits spent in 30 days, tests included" used={usage.credits.total} limit={usage.credits.totalLimit} digits={1} />}
            <Meter label="Your translations today" used={usage.you.translate} limit={usage.you.limits.translate} />
            <Meter label="Your ASL videos today" used={usage.you.generate} limit={usage.you.limits.generate} />
            <Meter label="All visitors: translations today" used={usage.everyone.translate} limit={usage.everyone.limits.translate} />
            {usage.quota ? <Meter label="Sign-Speak account: minutes used in 30 days" used={usage.quota.usedSeconds / 60} limit={usage.quota.limitSeconds ? usage.quota.limitSeconds / 60 : null} /> : <p className="text-sm text-muted-foreground">Account quota is not available in replay mode.</p>}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
