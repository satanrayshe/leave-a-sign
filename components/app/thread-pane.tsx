"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Download, Hand, History, MessageSquareText, PencilLine, PhoneCall, Send, StickyNote, Trash2, TriangleAlert, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { AslVideo } from "@/components/app/asl-video";
import { Confidence } from "@/components/app/confidence";
import { HoldButton } from "@/components/app/hold-button";
import { api, clock, download } from "@/lib/client";
import type { Desk } from "@/lib/desk";
import { toSrt, toVtt } from "@/lib/export";
import { checkPlainLanguage } from "@/lib/pipeline/plain";
import { findDetails, TOPIC_LABEL, type Detail, type Topic, type Urgency } from "@/lib/pipeline/triage";
import type { DeskThread } from "@/lib/service";
import { SampleCredit } from "@/components/app/sample-credit";
import type { DeskStatus } from "@/lib/threads";
import { cn } from "@/lib/utils";

const STATUS_LABEL: Record<DeskStatus, string> = { new: "New", open: "In progress", replied: "Replied", closed: "Closed" };
const URGENCY_LABEL: Record<Urgency, string> = { emergency: "Emergency", today: "Today", routine: "Routine" };
const DEPARTMENTS = ["Front desk", "Billing", "Pharmacy", "Clinical team", "Maintenance", "Manager"];

const QUICK_REPLIES = [
  "We got your message. We will reply today.",
  "Your appointment is confirmed. See you then.",
  "We could not understand the video. Please sign it again in a bright place.",
  "We need more information. What is your date of birth?",
  "This is done. Thank you for telling us.",
];

/** Wrap the details staff should verify (numbers, dates, times) so they stand out in the sentence. */
function withDetails(text: string, details: Detail[]) {
  const found = details.map((d) => d.text).filter((d) => text.includes(d));
  if (found.length === 0) return text;
  const parts: React.ReactNode[] = [];
  let rest = text;
  let key = 0;
  while (rest) {
    const next = found.map((d) => ({ d, i: rest.indexOf(d) })).filter((x) => x.i >= 0).sort((a, b) => a.i - b.i)[0];
    if (!next) break;
    if (next.i > 0) parts.push(rest.slice(0, next.i));
    parts.push(
      <mark key={key++} className="tabular rounded-sm bg-flag-wash px-0.5 font-semibold text-flag-ink underline decoration-flag decoration-2 underline-offset-2">
        {next.d}
      </mark>,
    );
    rest = rest.slice(next.i + next.d.length);
  }
  if (rest) parts.push(rest);
  return parts;
}

export function ThreadPane({ deskId, desk, thread, replay, onChange, onDeleted }: { deskId: string; desk: Desk; thread: DeskThread; replay: boolean; onChange: (t: DeskThread) => void; onDeleted: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [now, setNow] = useState(0);
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [note, setNote] = useState("");

  const act = async (body: Record<string, unknown>): Promise<{ thread?: DeskThread; aslError?: string | null; deleted?: boolean } | null> => {
    setBusy(true);
    try {
      const res = await api<{ thread?: DeskThread; aslError?: string | null; deleted?: boolean }>(`/api/desks/${deskId}/threads/${thread.id}`, { body });
      if (res.thread) onChange(res.thread);
      return res;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That did not work. Please try again.");
      return null;
    } finally {
      setBusy(false);
    }
  };

  // Opening a new message marks it as being worked on.
  useEffect(() => {
    if (thread.status === "new") {
      api<{ thread: DeskThread }>(`/api/desks/${deskId}/threads/${thread.id}`, { body: { action: "status", status: "open" } }).then((r) => onChange(r.thread), () => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thread.id]);

  const sentences = useMemo(() => thread.translation?.sentences ?? [], [thread.translation]);
  const usesSentences = Boolean(thread.sent && !thread.sent.edited && sentences.length);
  const cues = useMemo(() => sentences.map((s, i) => ({ start: s.start, end: s.end, text: thread.corrections[i]?.text ?? s.text })), [sentences, thread.corrections]);
  const activeIndex = cues.findIndex((c) => now >= c.start && now < c.end + 0.15);
  const reasons = thread.gate?.verdict === "check" ? thread.gate.reasons : [];
  const base = `${desk.name.replace(/\W+/g, "-").toLowerCase()}-${thread.id.slice(0, 8)}`;

  const seek = (t: number) => {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = t;
    v.play().catch(() => {});
  };

  const saveCorrection = async (index: number) => {
    const res = await act({ action: "correct", sentenceIndex: index, text: draft });
    if (res?.thread) {
      setEditing(null);
      const sentBack = res.thread.corrections[index]?.feedbackSent;
      toast.success(sentBack ? "Corrected. The fix was also sent to Sign-Speak as feedback." : "Corrected.");
    }
  };

  const exportTxt = () =>
    download(
      `${base}.txt`,
      [
        `Message to ${desk.name}`,
        `From: ${thread.from.name || "Unnamed signer"}`,
        ...(thread.from.contact ? [`Reach them at: ${thread.from.contact}`] : []),
        `Received: ${new Date(thread.sent?.at ?? thread.createdAt).toLocaleString()}`,
        `Model: ${thread.translation?.model ?? "none"}, confidence ${thread.translation?.confidence ?? "n/a"}`,
        "",
        thread.message,
        thread.sent?.note ? `\nTyped note: ${thread.sent.note}` : "",
        ...thread.replies.map((r) => `\nReply (${new Date(r.at).toLocaleString()}): ${r.text}`),
      ].join("\n"),
    );

  return (
    <article className="enter mx-auto max-w-4xl px-4 pb-24 pt-5 sm:px-7">
      {/* ---- who, when, and the controls ---- */}
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold leading-tight">{thread.from.name || "Unnamed signer"}</h1>
          {thread.from.contact && <p className="text-base">Reach them at: <span className="font-semibold">{thread.from.contact}</span></p>}
          <p className="tabular text-sm text-muted-foreground">
            Sent {new Date(thread.sent?.at ?? thread.createdAt).toLocaleDateString(undefined, { day: "numeric", month: "short" })} at {clock(thread.sent?.at ?? thread.createdAt)}
            {thread.source === "sample" && " · sample clip"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Menu label="Status" value={STATUS_LABEL[thread.status]}>
            <DropdownMenuRadioGroup value={thread.status} onValueChange={(v) => act({ action: "status", status: v })}>
              {(Object.keys(STATUS_LABEL) as DeskStatus[]).map((s) => (
                <DropdownMenuRadioItem key={s} value={s}>
                  {STATUS_LABEL[s]}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </Menu>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className="h-9 bg-card">
                <Download aria-hidden /> Export <ChevronDown aria-hidden className="size-3.5 opacity-60" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem onSelect={exportTxt}>Message and replies (.txt)</DropdownMenuItem>
              <DropdownMenuItem disabled={!cues.length} onSelect={() => download(`${base}.srt`, toSrt(cues), "application/x-subrip")}>
                Captions for the video (.srt)
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!cues.length} onSelect={() => download(`${base}.vtt`, toVtt(cues), "text/vtt")}>
                Captions for the video (.vtt)
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => download(`${base}.json`, JSON.stringify({ ...thread, mediaUrl: undefined }, null, 2), "application/json")}>Full record (.json)</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <HoldButton
            disabled={busy}
            onConfirm={async () => {
              const res = await act({ action: "delete" });
              if (res?.deleted) {
                toast.success("Message, video and history deleted.");
                onDeleted();
              }
            }}
          >
            <Trash2 aria-hidden className="size-4" /> Hold to delete
          </HoldButton>
        </div>
      </header>

      {/* ---- sorting ---- */}
      <div className="mt-4 flex flex-wrap items-center gap-1.5">
        <Menu label="Urgency" value={URGENCY_LABEL[thread.triage.urgency]} tone={thread.triage.urgency === "emergency" ? "stop" : thread.triage.urgency === "today" ? "flag" : undefined}>
          <DropdownMenuRadioGroup value={thread.triage.urgency} onValueChange={(v) => act({ action: "triage", urgency: v })}>
            {(Object.keys(URGENCY_LABEL) as Urgency[]).map((u) => (
              <DropdownMenuRadioItem key={u} value={u}>
                {URGENCY_LABEL[u]}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </Menu>
        <Menu label="Topic" value={TOPIC_LABEL[thread.triage.topic]}>
          <DropdownMenuRadioGroup value={thread.triage.topic} onValueChange={(v) => act({ action: "triage", topic: v })}>
            {(Object.keys(TOPIC_LABEL) as Topic[]).map((t) => (
              <DropdownMenuRadioItem key={t} value={t}>
                {TOPIC_LABEL[t]}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </Menu>
        <Menu label="Goes to" value={thread.triage.department}>
          <DropdownMenuRadioGroup value={thread.triage.department} onValueChange={(v) => act({ action: "triage", department: v })}>
            {DEPARTMENTS.map((d) => (
              <DropdownMenuRadioItem key={d} value={d}>
                {d}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </Menu>
        <span className="text-sm text-muted-foreground">
          {thread.triage.manual ? "Set by staff" : thread.triage.because.length ? `Sorted automatically: ${thread.triage.because.join(", ")}` : "Sorted automatically from the words"}
        </span>
      </div>

      {thread.triage.needsLiveHelp && (
        <div className="pop mt-4 flex gap-3 rounded-xl border border-stop/40 bg-stop-wash p-4" role="alert">
          <PhoneCall aria-hidden className="mt-0.5 size-5 shrink-0 text-stop" />
          <div>
            <p className="font-semibold">Do not handle this by message</p>
            <p className="text-[0.95rem]">It may be an emergency, and this line is not for those. Call the signer back through a video relay service or bring in a live interpreter now. A machine translation is not safe to act on alone here.</p>
            <p className="mt-1 text-[0.95rem] font-semibold">{thread.from.contact ? `They left this to reach them: ${thread.from.contact}` : "They left no videophone number or email."}</p>
          </div>
        </div>
      )}

      {(reasons.length > 0 || thread.sent?.edited) && (
        <div className="pop mt-4 flex gap-3 rounded-xl border border-flag bg-flag-wash p-4 text-flag-ink" role="alert">
          <TriangleAlert aria-hidden className="mt-0.5 size-5 shrink-0" />
          <div>
            <p className="font-semibold">{reasons.length ? "Check this against the video before you act on it" : "The signer changed the words"}</p>
            <ul className="mt-0.5 list-disc pl-5 text-[0.95rem]">
              {reasons.map((r) => (
                <li key={r.code}>{r.message}</li>
              ))}
              {thread.sent?.edited && <li>The signer edited the English themselves, so it is their wording, not the model&apos;s.</li>}
            </ul>
          </div>
        </div>
      )}

      {/* ---- the message: video beside the English ---- */}
      <section className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,19rem)_1fr]" aria-label="Message">
        <div>
          <video ref={videoRef} src={thread.mediaUrl} controls playsInline muted onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)} className="aspect-[4/3] w-full rounded-xl bg-foreground object-contain shadow-[0px_0px_0px_1px_rgba(0,0,0,0.06),0px_1px_1px_-0.5px_rgba(0,0,0,0.06),0px_3px_3px_-1.5px_rgba(0,0,0,0.06),_0px_6px_6px_-3px_rgba(0,0,0,0.06),0px_12px_12px_-6px_rgba(0,0,0,0.06),0px_24px_24px_-12px_rgba(0,0,0,0.06)]" aria-label="The signer's video" />
          <dl className="mt-3 space-y-1.5 text-sm">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-muted-foreground">Model confidence</dt>
              <dd>
                <Confidence value={thread.translation?.confidence} />
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-muted-foreground">Translated by</dt>
              <dd className="text-right font-medium">
                {thread.translation?.model ?? "Not translated"}
                {thread.translation?.recorded && <span className="block text-xs font-normal text-muted-foreground">recorded response</span>}
              </dd>
            </div>
            {thread.attempts.length > 1 && (
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted-foreground">Models tried</dt>
                <dd className="font-medium">{thread.attempts.length}</dd>
              </div>
            )}
          </dl>
          {thread.sample && <SampleCredit sample={thread.sample} />}
        </div>

        <div className="min-w-0">
          {usesSentences ? (
            <>
              <p className="mb-1.5 text-sm text-muted-foreground">Select a sentence to play that part of the video.</p>
              <ol className="space-y-1">
                {sentences.map((s, i) => {
                  const fixed = thread.corrections[i];
                  return (
                    <li key={s.ids[0]} className={cn("group rounded-lg transition-colors duration-[var(--t-state)]", activeIndex === i ? "bg-teal-wash" : "hover:bg-muted")}>
                      {editing === i ? (
                        <form
                          className="p-2"
                          onSubmit={(e) => {
                            e.preventDefault();
                            saveCorrection(i);
                          }}
                        >
                          <Label htmlFor={`fix-${i}`} className="sr-only">
                            Correct this sentence
                          </Label>
                          <Textarea id={`fix-${i}`} autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} rows={3} className="bg-card text-base" />
                          <div className="mt-2 flex gap-2">
                            <Button type="submit" disabled={busy || !draft.trim()}>
                              Save correction
                            </Button>
                            <Button type="button" variant="ghost" onClick={() => setEditing(null)}>
                              Cancel
                            </Button>
                          </div>
                        </form>
                      ) : (
                        <div className="flex items-start gap-1">
                          <button type="button" onClick={() => seek(s.start)} className="flex-1 rounded-lg px-3 py-2 text-left text-lg leading-relaxed" aria-label={`Play from ${Math.round(s.start)} seconds: ${fixed?.text ?? s.text}`}>
                            <span className="tabular mr-2 align-middle font-mono text-xs text-muted-foreground">
                              {Math.floor(s.start / 60)}:{String(Math.floor(s.start % 60)).padStart(2, "0")}
                            </span>
                            {withDetails(fixed?.text ?? s.text, thread.triage.details)}
                            {fixed && (
                              <span className="ml-2 inline-flex items-center gap-1 align-middle text-xs font-medium text-ok">
                                <Check aria-hidden className="size-3" /> corrected by staff
                              </span>
                            )}
                          </button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="mt-1.5 shrink-0 opacity-60 hover:opacity-100 focus-visible:opacity-100"
                            aria-label="Correct this sentence"
                            onClick={() => {
                              setDraft(fixed?.text ?? s.text);
                              setEditing(i);
                            }}
                          >
                            <PencilLine aria-hidden />
                          </Button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
            </>
          ) : (
            <>
              <p className="text-lg leading-relaxed">{thread.message ? withDetails(thread.message, thread.triage.details) : <span className="text-muted-foreground">No English text. Watch the video.</span>}</p>
              {thread.sent?.edited && thread.translation?.text && (
                <details className="mt-3 text-sm">
                  <summary className="cursor-pointer font-medium text-muted-foreground">What IRIS 5 produced before the signer changed it</summary>
                  <p className="mt-1.5 rounded-lg bg-muted p-3 leading-relaxed">{thread.translation.text}</p>
                </details>
              )}
            </>
          )}

          {thread.sent?.note && (
            <p className="mt-3 flex gap-2 rounded-lg bg-muted p-3">
              <MessageSquareText aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span>
                <span className="font-medium">Typed by the signer:</span> {thread.sent.note}
              </span>
            </p>
          )}

          {thread.triage.details.length > 0 && (
            <div className="mt-4 border-t border-line pt-3">
              <p className="text-sm font-semibold">Verify against the video before acting</p>
              <p className="text-sm text-muted-foreground">Numbers, dates and times are where a wrong sign costs the most.</p>
              <ul className="mt-2 flex flex-wrap gap-1.5">
                {thread.triage.details.map((d, i) => (
                  <li key={`${d.index}-${i}`} className="tabular rounded-md border border-flag bg-flag-wash px-2 py-0.5 text-sm font-semibold text-flag-ink">
                    {d.text} <span className="font-normal opacity-70">{d.kind}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </section>

      {/* ---- replies ---- */}
      <section className="mt-8" aria-labelledby="replies-h">
        <h2 id="replies-h" className="text-lg font-bold">
          Reply
        </h2>
        {thread.replies.length > 0 && (
          <ul className="mt-3 space-y-4">
            {thread.replies.map((r) => (
              <li key={r.id} className="enter rounded-xl border bg-card p-4">
                <p className="tabular flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground">
                  <span>Sent at {clock(r.at)}</span>
                  {r.readAt ? (
                    <span className="inline-flex items-center gap-1 text-ok">
                      <Check aria-hidden className="size-3.5" /> Opened by the signer at {clock(r.readAt)}
                    </span>
                  ) : (
                    <span>Not opened yet</span>
                  )}
                </p>
                <div className="mt-2 grid gap-4 sm:grid-cols-[minmax(0,15rem)_1fr]">
                  {r.genId && <AslVideo genId={r.genId} />}
                  <div className="min-w-0">
                    <p className="text-base leading-relaxed">{r.text}</p>
                    {r.videoFailed && <p className="mt-1.5 text-sm text-muted-foreground">Sign-Speak could not make the ASL video, so this reply went as text only.</p>}
                    {r.genId && <ReadBack deskId={deskId} threadId={thread.id} reply={r} onChange={onChange} />}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
        <Composer disabled={busy} replay={replay} onSend={(text, asl) => act({ action: "reply", text, asl })} />
      </section>

      {/* ---- notes and history ---- */}
      <section className="mt-8 grid gap-6 border-t border-line pt-6 md:grid-cols-2" aria-label="Notes and history">
        <div>
          <h2 className="flex items-center gap-2 font-bold">
            <StickyNote aria-hidden className="size-4" /> Internal notes
          </h2>
          <p className="text-sm text-muted-foreground">Only staff see these.</p>
          <ul className="mt-2 space-y-2">
            {thread.notes.map((n) => (
              <li key={n.at} className="rounded-lg bg-flag-wash/60 p-2.5 text-sm">
                {n.text} <span className="tabular text-muted-foreground">· {clock(n.at)}</span>
              </li>
            ))}
          </ul>
          <form
            className="mt-2 flex gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if ((await act({ action: "note", text: note }))?.thread) setNote("");
            }}
          >
            <Label htmlFor="note" className="sr-only">
              Add a note
            </Label>
            <input id="note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a note for your team" maxLength={1000} className="h-9 min-w-0 flex-1 rounded-lg border border-input bg-card px-3 text-sm" />
            <Button type="submit" variant="outline" className="h-9 bg-card" disabled={busy || !note.trim()}>
              Add
            </Button>
          </form>
        </div>
        <div>
          <button type="button" onClick={() => setShowHistory((v) => !v)} aria-expanded={showHistory} className="flex items-center gap-2 font-bold">
            <History aria-hidden className="size-4" /> History <span className="tabular font-normal text-muted-foreground">{thread.timeline.length} steps</span>
            <ChevronDown aria-hidden className={cn("size-4 transition-transform duration-[var(--t-state)]", showHistory && "rotate-180")} />
          </button>
          <p className="text-sm text-muted-foreground">Everything that happened to this message, in order.</p>
          {showHistory && (
            <ol className="pop mt-2 space-y-1.5 border-l-2 border-line pl-3 text-sm">
              {thread.timeline.map((item, i) => (
                <li key={i}>
                  <span className="tabular font-mono text-xs text-muted-foreground">{clock(item.at)}</span> <span className="font-medium">{item.label}</span>
                  {item.detail && <span className="text-muted-foreground"> · {item.detail}</span>}
                </li>
              ))}
            </ol>
          )}
        </div>
      </section>
    </article>
  );
}

function Menu({ label, value, tone, children }: { label: string; value: string; tone?: "stop" | "flag"; children: React.ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" className={cn("h-9 bg-card", tone === "stop" && "border-stop/50 bg-stop-wash", tone === "flag" && "border-flag bg-flag-wash text-flag-ink")}>
          <span className="font-normal text-muted-foreground">{label}</span> {value} <ChevronDown aria-hidden className="size-3.5 opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-48">
        <DropdownMenuLabel>{label}</DropdownMenuLabel>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Composer({ onSend, disabled, replay }: { onSend: (text: string, asl: boolean) => Promise<{ thread?: DeskThread; aslError?: string | null } | null>; disabled: boolean; replay: boolean }) {
  const [text, setText] = useState("");
  const [asl, setAsl] = useState(!replay);
  const [sending, setSending] = useState(false);
  const issues = useMemo(() => checkPlainLanguage(text), [text]);

  const send = async () => {
    setSending(true);
    const res = await onSend(text, asl);
    setSending(false);
    if (res?.thread) {
      setText("");
      if (res.aslError) toast.warning(`The text reply was sent. The ASL video was not made: ${res.aslError}`);
      else toast.success(asl ? "Reply sent. The ASL video is being made." : "Reply sent.");
    }
  };

  return (
    <form
      className="mt-3 rounded-xl border bg-card p-3 shadow-[0px_2px_3px_-1px_rgba(0,0,0,0.1),0px_1px_0px_0px_rgba(25,28,33,0.02),0px_0px_0px_1px_rgba(25,28,33,0.08)]"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) send();
      }}
    >
      <Label htmlFor="reply" className="sr-only">
        Write a reply
      </Label>
      <Textarea id="reply" value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={1500} placeholder="Write a short, plain reply. It is sent as text and signed in ASL." className="border-0 bg-transparent text-base shadow-none focus-visible:ring-0" />

      {issues.length > 0 && (
        <ul className="pop mx-1 mb-2 space-y-1 rounded-lg bg-flag-wash p-2.5 text-sm text-flag-ink" aria-label="Plain-language suggestions" aria-live="polite">
          {issues.map((it, i) => (
            <li key={i}>
              <span className="font-semibold">“{it.text}”</span> {it.advice}
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="outline" className="h-9 bg-card">
                Quick replies <ChevronDown aria-hidden className="size-3.5 opacity-60" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="w-80">
              {QUICK_REPLIES.map((q) => (
                <DropdownMenuItem key={q} onSelect={() => setText(q)} className="whitespace-normal">
                  {q}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <button
            type="button"
            role="switch"
            aria-checked={asl}
            disabled={replay}
            onClick={() => setAsl((v) => !v)}
            title={replay ? "Needs a Sign-Speak key" : undefined}
            className={cn("inline-flex h-9 items-center gap-2 rounded-lg border px-2.5 text-sm font-medium transition-colors duration-[var(--t-state)] disabled:opacity-50", asl ? "border-teal bg-teal-wash" : "border-border bg-card text-muted-foreground")}
          >
            {asl ? <Hand aria-hidden className="size-4" /> : <X aria-hidden className="size-4" />}
            {asl ? "Also signed in ASL" : "Text only"}
          </button>
        </div>
        {/* While sending, the button itself is the progress display. */}
        <button type="submit" disabled={disabled || sending || !text.trim()} className="relative inline-flex h-10 min-w-36 items-center justify-center gap-2 overflow-hidden rounded-lg bg-primary px-4 font-semibold text-primary-foreground transition-[filter,transform] duration-[var(--t-press)] hover:brightness-110 active:scale-[0.98] disabled:opacity-50">
          {sending && <span aria-hidden className="absolute inset-y-0 left-0 w-full origin-left animate-[fill_2.2s_var(--ease-out-soft)_forwards] bg-teal/45" />}
          <span className="relative inline-flex items-center gap-2">
            <Send aria-hidden className="size-4" /> {sending ? "Sending…" : "Send reply"}
          </span>
        </button>
      </div>
    </form>
  );
}

/**
 * The ASL reply video, translated back to English by IRIS 5. It shows staff what the
 * signed version of their reply says, and whether its days, times and numbers survived.
 */
function ReadBack({ deskId, threadId, reply, onChange }: { deskId: string; threadId: string; reply: DeskThread["replies"][number]; onChange: (t: DeskThread) => void }) {
  const state = reply.readback?.state;
  const settled = state === "done" || state === "failed";
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (settled || problem) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const res = await api<{ thread: DeskThread }>(`/api/desks/${deskId}/threads/${threadId}`, { body: { action: "readback", replyId: reply.id } });
        if (stop) return;
        const next = res.thread.replies.find((x) => x.id === reply.id)?.readback?.state;
        if (next !== state) onChange(res.thread);
        if (next !== "done" && next !== "failed") timer = setTimeout(tick, 4000);
      } catch (e) {
        if (!stop) setProblem(e instanceof Error ? e.message : "The read-back could not be run.");
      }
    };
    timer = setTimeout(tick, 3000);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [deskId, threadId, reply.id, state, settled, problem, onChange]);

  const rb = reply.readback;
  if (problem || state === "failed") return <p className="mt-3 text-sm text-muted-foreground">{problem ?? "IRIS 5 could not read the ASL video back. The text reply was sent as written."}</p>;
  if (!rb || rb.state === "running")
    return (
      <div className="mt-3" role="status">
        <p className="text-sm text-muted-foreground">IRIS 5 is reading the ASL video back, to check it says the same thing…</p>
        <div className="shimmer mt-2 h-5 w-4/5 rounded" aria-hidden />
      </div>
    );
  const missing = rb.missing ?? [];
  return (
    <div className={cn("pop mt-3 rounded-lg border p-3 text-sm", missing.length ? "border-flag bg-flag-wash" : "border-line bg-muted/60")}>
      <p className="font-semibold">{missing.length ? "The ASL video may not carry every detail" : "Read back by IRIS 5"}</p>
      <p className="mt-1 leading-relaxed">“{rb.text}”</p>
      {missing.length ? (
        <p className="mt-1.5 text-flag-ink">
          Not found in the read-back: <strong>{missing.join(", ")}</strong>. The text reply is correct as you wrote it. Shorter sentences usually sign more clearly.
        </p>
      ) : (
        <p className="mt-1.5 inline-flex items-center gap-1.5 text-ok">
          <Check aria-hidden className="size-3.5" /> {findDetails(reply.text).length ? "Days, times and numbers came back the same." : "The signed reply reads back as expected."}
        </p>
      )}
    </div>
  );
}
