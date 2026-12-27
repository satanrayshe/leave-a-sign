"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Check, Hand, PencilLine, PhoneCall, RotateCcw, TriangleAlert, Upload, Video } from "lucide-react";
import { toast } from "sonner";
import { Agree, useAgreed } from "@/components/app/agree";
import { triage } from "@/lib/pipeline/triage";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { AslVideo } from "@/components/app/asl-video";
import { Confidence } from "@/components/app/confidence";
import { Recorder, type Recording } from "@/components/app/recorder";
import { api, ApiProblem, clock, putWithProgress, steadyLink } from "@/lib/client";
import { enlargeIfSmall } from "@/lib/enlarge";
import { useWatch } from "@/lib/watch";
import { SampleCredit } from "@/components/app/sample-credit";
import { SignedInstructions } from "@/components/app/signed-instructions";
import { movesFocus, screenKey, showsEmergencyNotice, signerScreen } from "@/lib/signer-view";
import type { Sample } from "@/lib/samples";
import type { SignerThread } from "@/lib/service";
import { cn } from "@/lib/utils";

interface LineInfo {
  name: string;
  replay: boolean;
  /** "temporary" while the store is refusing requests and nothing can be saved. */
  storage?: "ok" | "temporary";
  maxSeconds: number;
  maxBytes: number;
  samples: Sample[];
}

type View = "home" | "camera" | "preview" | "thread";

const MODEL_NAME: Record<string, string> = { "iris.5.glimpse": "IRIS 5 Glimpse", "iris.5.glance": "IRIS 5 Glance", "iris.5.view": "IRIS 5 View", "iris.5.gaze": "IRIS 5 Gaze", "slr.4.md": "SLR 4" };
const modelName = (m: string) => MODEL_NAME[m] ?? m;

const TIPS = ["Face a window or a lamp, so your hands are bright.", "Step back until your head and both hands fit in the frame.", "Hold the phone still, or lean it on something.", "Start and finish with your hands down."];

function useMine(lineId: string) {
  const key = `las:mine:${lineId}`;
  const [mine, setMine] = useState<Array<{ id: string; at: number }>>([]);
  useEffect(() => {
    try {
      setMine(JSON.parse(localStorage.getItem(key) ?? "[]"));
    } catch {
      /* private mode */
    }
  }, [key]);
  const add = useCallback(
    (id: string) => {
      setMine((prev) => {
        const next = [{ id, at: Date.now() }, ...prev.filter((m) => m.id !== id)].slice(0, 20);
        try {
          localStorage.setItem(key, JSON.stringify(next));
        } catch {
          /* private mode */
        }
        return next;
      });
    },
    [key],
  );
  return { mine, add };
}

export function Signer({ lineId, initialThread }: { lineId: string; initialThread?: string }) {
  const [line, setLine] = useState<LineInfo | null>(null);
  const [missing, setMissing] = useState<string | null>(null);
  const [down, setDown] = useState(false);
  const [view, setView] = useState<View>(initialThread ? "thread" : "home");
  const [recording, setRecording] = useState<Recording | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [threadId, setThreadId] = useState<string | null>(initialThread ?? null);
  // The message this page started itself, as opposed to one opened from a saved link.
  const [startedId, setStartedId] = useState<string | null>(null);
  const [thread, setThread] = useState<SignerThread | null>(null);
  const [upload, setUpload] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [enlarging, setEnlarging] = useState<number | null>(null);
  const [liveSamples, setLiveSamples] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const uploading = useRef<AbortController | null>(null);
  const [agreed, setAgreed] = useAgreed();
  const { mine, add } = useMine(lineId);
  const showThread = useCallback((t: SignerThread) => setThread({ ...t, media: steadyLink(t.id, t.media) }), []);
  const storageOff = line?.storage === "temporary";

  useEffect(() => {
    api<LineInfo>(`/api/lines/${lineId}`)
      .then(setLine)
      .catch((e) => {
        setDown(e instanceof ApiProblem && e.status === 503);
        setMissing(e instanceof Error ? e.message : "This link does not work.");
      });
  }, [lineId]);

  useEffect(() => {
    if (!recording) return setPreviewUrl(null);
    const url = URL.createObjectURL(recording.blob);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [recording]);

  const openThread = useCallback(
    (id: string | null) => {
      setThreadId(id);
      setThread(null);
      setView(id ? "thread" : "home");
      const url = new URL(window.location.href);
      if (id) url.searchParams.set("m", id);
      else url.searchParams.delete("m");
      window.history.replaceState(null, "", url);
    },
    [],
  );

  // Asking again moves the translation along on the server, then watches for replies. What is awaited decides how often.
  const phase = !thread ? "new" : thread.stage === "translating" ? "translating" : thread.sent ? "sent" : "review";
  const { paused, checkNow } = useWatch(view === "thread" && threadId && upload === null ? `${threadId}:${phase}` : null, async (live) => {
    try {
      const { thread: t } = await api<{ thread: SignerThread }>(`/api/lines/${lineId}/threads/${threadId}`);
      if (!live()) return { sig: "", wait: null };
      showThread(t);
      const waitingForAsl = t.replies.some((r) => r.asl === "checking");
      return {
        sig: JSON.stringify([t.stage, t.translation?.text, t.replies.map((r) => [r.id, r.asl])]),
        // The review screen waits for the signer, not the server. A sent message waits for a person at the desk.
        wait: t.stage === "translating" ? 2500 : waitingForAsl ? 4000 : t.sent ? "slow" : null,
      };
    } catch (e) {
      if (!live()) return { sig: "", wait: null };
      if (e instanceof ApiProblem && e.status === 404) {
        toast.error(e.message);
        openThread(null);
        return { sig: "", wait: null };
      }
      // A limit or a storage problem is said once, and the page keeps trying on the slow schedule.
      if (e instanceof ApiProblem && (e.status === 429 || e.status === 503)) toast.error(e.message, { id: "watch-problem" });
      throw e;
    }
  });

  const start = async (source: "camera" | "upload" | "sample", payload: { blob?: Blob; mime?: string; sampleId?: string }) => {
    setBusy(true);
    let started: string | null = null;
    try {
      const res = await api<{ threadId: string; upload: { url: string; headers: Record<string, string> } | null }>(`/api/lines/${lineId}/threads`, {
        body: { source, mime: payload.mime, bytes: payload.blob?.size, sampleId: payload.sampleId, live: source === "sample" && liveSamples, agreed },
      });
      add(res.threadId);
      started = res.threadId;
      setStartedId(res.threadId);
      if (res.upload && payload.blob) {
        setUpload(0);
        openThread(res.threadId);
        uploading.current = new AbortController();
        await putWithProgress(res.upload.url, res.upload.headers, payload.blob, setUpload, uploading.current.signal);
        setUpload(null);
      } else {
        openThread(res.threadId);
      }
      setRecording(null);
    } catch (e) {
      setUpload(null);
      // Going back during the upload stops it on purpose: nothing to report.
      if (e instanceof DOMException && e.name === "AbortError") return;
      toast.error(e instanceof Error ? e.message : "That did not work. Please try again.");
      if (started) {
        // The video never arrived, so the half-made message is removed and the signer can try again.
        api(`/api/lines/${lineId}/threads/${started}`, { body: { action: "discard" } }).catch(() => {});
        openThread(null);
      }
    } finally {
      setBusy(false);
    }
  };

  // Leaving a message that was never sent deletes its video from storage.
  const leave = () => {
    uploading.current?.abort();
    uploading.current = null;
    // Asked for by id even when the page has not loaded the message yet. The server refuses if it was already sent.
    if (threadId && !thread?.sent) api(`/api/lines/${lineId}/threads/${threadId}`, { body: { action: "discard" } }).catch(() => {});
    openThread(null);
  };

  const onFile = (file: File | undefined) => {
    if (!file || !line) return;
    if (!/^video\/(webm|mp4|quicktime)/.test(file.type)) return toast.error("Please choose a WebM, MP4 or MOV video.");
    if (file.size > line.maxBytes) return toast.error(`That video is too large. The limit is ${Math.round(line.maxBytes / 1024 / 1024)} MB.`);
    setBusy(true);
    setEnlarging(0);
    enlargeIfSmall(file, setEnlarging, line.maxSeconds)
      .then((r) => start("upload", { blob: r.blob, mime: r.mime }))
      .catch((e) => {
        setBusy(false);
        toast.error(e instanceof Error ? e.message : "This video could not be opened.");
      })
      .finally(() => setEnlarging(null));
  };

  useHeadingFocus(view === "thread" ? "thread" : view);

  if (missing) {
    return (
      <Shell title="Leave a Sign">
        <div className="rounded-xl border bg-card p-6 text-center">
          <p className="text-lg font-semibold">{down ? "This page cannot be opened right now" : "This link does not lead to a desk"}</p>
          <p className="mt-1 text-muted-foreground">{missing}</p>
          <Button asChild className="mt-4 h-11 px-5 text-base">
            <Link href="/">Open a demo desk</Link>
          </Button>
        </div>
      </Shell>
    );
  }

  return (
    <Shell title={line?.name ?? ""} onBack={view === "home" ? undefined : () => (view === "preview" ? setView("camera") : leave())}>
      {view === "home" && (
        <div className="enter">
          <h1 tabIndex={-1} className="outline-none text-balance text-3xl font-bold leading-tight sm:text-4xl">
            Sign your message{line ? <> to {line.name}</> : null}.
          </h1>
          <ol className="mt-4 grid gap-2 text-lg">
            {[
              [Video, "Sign your message."],
              [Check, "Check the English. Nothing is sent before you say yes."],
              [Hand, "The reply comes back in ASL and in text."],
            ].map(([Icon, line], i) => {
              const I = Icon as typeof Video;
              return (
                <li key={i} className="flex items-center gap-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-teal-wash text-teal-ink">
                    <I aria-hidden className="size-5" />
                  </span>
                  {line as string}
                </li>
              );
            })}
          </ol>

          <SignedInstructions className="mt-5" />

          {storageOff && (
            <p className="mt-6 flex items-start gap-2 rounded-xl border border-flag bg-flag-wash px-4 py-3 text-flag-ink" role="status">
              <TriangleAlert aria-hidden className="mt-0.5 size-5 shrink-0" />
              <span>
                <strong>Recording is switched off for now.</strong> This demo&apos;s storage is not available, so a new video cannot be saved. The sample messages below still work: they play from recordings that ship with the site. Nothing here is kept.
              </span>
            </p>
          )}

          <Agree agreed={agreed} onChange={setAgreed} what="Your video is sent to Sign-Speak to be translated." className="mt-6" />

          <div className="mt-3 grid gap-3">
            <button
              type="button"
              disabled={!agreed || storageOff}
              onClick={() => setView("camera")}
              className="group flex items-center gap-4 rounded-2xl bg-primary p-4 pr-6 text-left text-primary-foreground transition-transform duration-[var(--t-press)] hover:brightness-110 active:scale-[0.985] disabled:pointer-events-none disabled:opacity-50"
            >
              <span className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-teal text-foreground">
                <Video aria-hidden className="size-7" />
              </span>
              <span>
                <span className="block text-xl font-semibold">Open the camera</span>
                <span className="block text-primary-foreground/75">Up to {line?.maxSeconds ?? 45} seconds. No sound is recorded.</span>
              </span>
            </button>

            <input ref={fileRef} type="file" accept="video/webm,video/mp4,video/quicktime" className="sr-only" tabIndex={-1} aria-label="Upload a video you already recorded" onChange={(e) => onFile(e.target.files?.[0])} />
            <Button variant="outline" disabled={busy || !agreed || storageOff} className="h-14 justify-start gap-3 rounded-2xl bg-card px-4 text-base" onClick={() => fileRef.current?.click()}>
              <Upload aria-hidden className="size-5" />
              {enlarging !== null && enlarging > 0 ? `Enlarging a small video so it can be read: ${Math.round(enlarging * 100)}%` : "Upload a video you already recorded"}
            </Button>
          </div>

          <p className="mt-5 flex items-start gap-2.5 rounded-xl border border-stop/40 bg-card px-4 py-3 text-base">
            <PhoneCall aria-hidden className="mt-1 size-4 shrink-0 text-stop" />
            <span>
              <strong>Not for emergencies.</strong> Nobody watches this line all the time. Text 911 or call through your video relay service.
            </span>
          </p>

          {line && (
            <section className="mt-9" aria-labelledby="samples-h">
              <h2 id="samples-h" className="text-base font-semibold">
                No camera, or you do not sign? Send a sample clip.
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">Each one shows the answer IRIS 5 gave when it was run for this demo. Your own recordings always go to the live API.</p>
              {!line.replay && (
                <label className="mt-2 flex w-fit cursor-pointer items-center gap-2 text-sm">
                  <input type="checkbox" checked={liveSamples} onChange={(e) => setLiveSamples(e.target.checked)} className="size-4 accent-[var(--primary)]" />
                  Run the sample on the live API instead (uses the demo&apos;s daily allowance)
                </label>
              )}
              <div className="mt-4">
                <p className="text-xs text-muted-foreground">Written for this demo and signed by the Sign-Speak avatar. No person appears in these. Two were darkened or cropped to show a poor recording.</p>
                <ul className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {line.samples.map((s) => (
                    <li key={s.id}>
                      <button type="button" disabled={busy || !agreed} onClick={() => start("sample", { sampleId: s.id })} className="group block w-full rounded-xl text-left transition-transform duration-[var(--t-press)] active:scale-[0.98] disabled:opacity-60">
                        <span className="relative block aspect-[16/9] overflow-hidden rounded-xl bg-muted ring-1 ring-border">
                          <video src={`/samples/${s.id}.mp4#t=1`} muted playsInline preload="metadata" className="h-full w-full object-cover" aria-hidden tabIndex={-1} />
                          <span className="tabular absolute bottom-1 right-1 rounded bg-foreground/80 px-1.5 py-0.5 text-[0.7rem] font-medium text-primary-foreground">{s.seconds}s</span>
                        </span>
                        <span className="mt-1.5 block text-sm font-semibold leading-snug group-hover:underline">{s.title}</span>
                        <span className="block text-xs leading-snug text-muted-foreground">{s.shows}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          )}

          {mine.length > 0 && (
            <section className="mt-9" aria-labelledby="mine-h">
              <h2 id="mine-h" className="text-base font-semibold">
                Your messages on this device
              </h2>
              <ul className="mt-2 divide-y divide-line rounded-xl border bg-card">
                {mine.map((m) => (
                  <li key={m.id}>
                    <button type="button" onClick={() => openThread(m.id)} className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-muted">
                      <span className="font-medium">Message from {new Date(m.at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</span>
                      <span className="tabular text-sm text-muted-foreground">{clock(m.at)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}

      {view === "camera" && line && (
        <h1 tabIndex={-1} className="sr-only outline-none">
          Record your message
        </h1>
      )}
      {view === "camera" && line && (
        <Recorder
          maxSeconds={line.maxSeconds}
          onCancel={() => setView("home")}
          onDone={(r) => {
            setRecording(r);
            setView("preview");
          }}
        />
      )}

      {view === "preview" && recording && previewUrl && (
        <div className="enter">
          <h1 tabIndex={-1} className="outline-none text-2xl font-bold">Is this the video you want to send?</h1>
          <video src={previewUrl} controls playsInline muted className="mt-4 aspect-[4/3] w-full max-w-md rounded-2xl bg-foreground object-contain" />
          {(recording.tooDark || recording.littleMovement || recording.seconds < 2) && (
            <Notice tone="flag" className="mt-4" title="This video may be hard to read">
              <ul className="list-disc pl-5">
                {recording.tooDark && <li>It looks dark. Face a light or a window.</li>}
                {recording.littleMovement && <li>We saw very little movement. Are your hands in the frame?</li>}
                {recording.seconds < 2 && <li>It is very short.</li>}
              </ul>
            </Notice>
          )}
          <div className="mt-5 flex flex-wrap gap-3">
            <Button disabled={busy} className="h-12 px-6 text-base" onClick={() => start("camera", { blob: recording.blob, mime: recording.mime })}>
              Use this video
            </Button>
            <Button variant="outline" className="h-12 bg-card px-5 text-base" onClick={() => setView("camera")}>
              <RotateCcw aria-hidden /> Record again
            </Button>
          </div>
        </div>
      )}

      {view === "thread" && (
        <ThreadView lineId={lineId} thread={thread} upload={upload} fresh={startedId !== null && startedId === threadId} onThread={showThread} onAgain={leave} deskName={line?.name ?? "the desk"} replay={line?.replay ?? false} paused={paused} onCheck={checkNow} />
      )}
    </Shell>
  );
}

/**
 * When the page changes screen, keyboard and screen-reader focus goes to the new screen's
 * heading, so the next Tab starts there and not at a control that has gone.
 */
function useHeadingFocus(key: string) {
  const previous = useRef<string | null>(null);
  useEffect(() => {
    const move = movesFocus(previous.current, key);
    previous.current = key;
    if (move) document.querySelector<HTMLElement>("#main h1")?.focus({ preventScroll: false });
  }, [key]);
}

function Shell({ title, onBack, children }: { title: string; onBack?: () => void; children: React.ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col px-4 pb-16 sm:px-6">
      <header className="flex h-16 items-center justify-between">
        <div className="flex min-w-0 items-center gap-2">
          {onBack && (
            <Button variant="ghost" size="icon-lg" onClick={onBack} aria-label="Back">
              <ArrowLeft aria-hidden className="size-5" />
            </Button>
          )}
          <span className="flex items-center gap-2 font-semibold">
            <span aria-hidden className="flex size-7 items-center justify-center rounded-md bg-teal text-foreground">
              <Hand className="size-4" />
            </span>
            <span className="truncate">{title || "Leave a Sign"}</span>
          </span>
        </div>
        <Link href="/about" className="text-sm text-muted-foreground underline-offset-4 hover:underline">
          Privacy
        </Link>
      </header>
      <main id="main" className="pt-3">
        {children}
      </main>
    </div>
  );
}

function Notice({ tone, title, children, className }: { tone: "flag" | "stop" | "teal"; title: string; children?: React.ReactNode; className?: string }) {
  const tones = { flag: "border-flag bg-flag-wash text-flag-ink", stop: "border-stop/40 bg-stop-wash text-foreground", teal: "border-teal/50 bg-teal-wash text-foreground" };
  return (
    <div className={cn("rounded-xl border p-4", tones[tone], className)} role={tone === "teal" ? undefined : "alert"}>
      <p className="flex items-center gap-2 font-semibold">
        {tone !== "teal" && <TriangleAlert aria-hidden className="size-4 shrink-0" />}
        {title}
      </p>
      {children && <div className="mt-1.5 text-[0.95rem] leading-relaxed">{children}</div>}
    </div>
  );
}

function ThreadView({ lineId, thread, upload, fresh, onThread, onAgain, deskName, replay, paused, onCheck }: { lineId: string; thread: SignerThread | null; upload: number | null; fresh: boolean; onThread: (t: SignerThread) => void; onAgain: () => void; deskName: string; replay: boolean; paused: boolean; onCheck: () => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [busy, setBusy] = useState(false);
  const [waited, setWaited] = useState(0);
  const screen = signerScreen({ upload, thread, startedHere: fresh });
  useHeadingFocus(screenKey("thread", screen));
  const translating = screen === "translating";

  useEffect(() => {
    if (!translating) return;
    const t0 = Date.now();
    const id = setInterval(() => setWaited((Date.now() - t0) / 1000), 500);
    return () => clearInterval(id);
  }, [translating]);

  // What is marked for checking follows the words on the page: after a fix, the fixed words.
  const fixed = Boolean(thread?.translation) && text.trim() !== "" && text !== thread?.translation?.text;
  const review = useMemo(() => (fixed ? triage(text) : null), [fixed, text]);
  const details = review?.details ?? thread?.details ?? [];
  const needsLiveHelp = review?.needsLiveHelp ?? thread?.needsLiveHelp ?? false;
  // The box starts from IRIS 5's words. After that it belongs to the signer: closing the editor keeps their fix.
  const translated = thread?.translation?.text;
  useEffect(() => {
    if (translated !== undefined) setText(translated);
  }, [translated]);

  // Opening the page counts as reading the replies.
  const unread = thread?.replies.some((r) => !r.readAt) ?? false;
  useEffect(() => {
    if (thread && unread) api(`/api/lines/${lineId}/threads/${thread.id}`, { body: { action: "read" } }).catch(() => {});
  }, [thread, unread, lineId]);

  const act = async (body: Record<string, unknown>) => {
    if (!thread) return;
    setBusy(true);
    try {
      const { thread: t } = await api<{ thread: SignerThread }>(`/api/lines/${lineId}/threads/${thread.id}`, { body });
      onThread(t);
      return t;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That did not work. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  /* ---- waiting: the action button's place is taken by the progress bar ---- */
  if (translating) {
    const tried = thread?.attempts ?? [];
    const current = tried.find((a) => a.outcome === "running");
    const failedBefore = tried.filter((a) => a.outcome === "empty" || a.outcome === "failed");
    const label = upload !== null ? `Uploading ${Math.round(upload * 100)}%` : current ? `${modelName(current.model)} is reading your signing` : "Getting ready";
    // Translations took 10 to 35 seconds in the test runs. The bar shows honest elapsed time against that.
    const fraction = upload !== null ? upload * 0.25 : 0.25 + 0.7 * Math.min(1, waited / 35);
    return (
      <div className="enter">
        <h1 tabIndex={-1} className="outline-none text-2xl font-bold">Translating your message</h1>
        <div className="mt-5 overflow-hidden rounded-xl bg-primary text-primary-foreground" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(fraction * 100)} aria-label={label}>
          <div className="relative h-12">
            <div className="absolute inset-y-0 left-0 bg-teal/45" style={{ width: `${fraction * 100}%`, transition: "width 600ms linear" }} />
            <p className="relative flex h-full items-center justify-between px-4 font-semibold">
              <span>{label}</span>
              <span className="tabular text-primary-foreground/75">{Math.floor(waited)}s</span>
            </p>
          </div>
        </div>
        {failedBefore.length > 0 && (
          <p className="pop mt-3 text-sm text-muted-foreground" role="status">
            {failedBefore.map((a) => modelName(a.model)).join(" and ")} could not process the video, so it is being tried once more on another model.
          </p>
        )}
        <div className="mt-6 space-y-3" aria-hidden>
          <div className="shimmer h-7 w-11/12 rounded-md" />
          <div className="shimmer h-7 w-full rounded-md" />
          <div className="shimmer h-7 w-2/3 rounded-md" />
        </div>
        <p className="mt-6 text-sm text-muted-foreground">This usually takes 15 to 40 seconds. You can keep this page open.</p>
        {paused && (
          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-flag bg-flag-wash px-4 py-3 text-flag-ink" role="status">
            <p>This is taking much longer than usual, and the page has stopped checking by itself.</p>
            <Button className="h-11 px-4 text-base" onClick={onCheck}>
              <RotateCcw aria-hidden /> Check again
            </Button>
          </div>
        )}
        <div className="mt-6 rounded-xl border border-line bg-card px-4 py-3">
          <h2 className="text-base font-semibold">What happens next</h2>
          <ol className="mt-1.5 list-decimal space-y-1 pl-5 text-base">
            <li>The English appears here for you to check.</li>
            <li>Days, times and numbers are marked. A translation can sound right and still have one of them wrong.</li>
            <li>Nothing goes to {deskName} until you press send. You can fix a word or sign again.</li>
          </ol>
        </div>
      </div>
    );
  }

  /* ---- a saved link, before the message has loaded: no claim about what is happening to it ---- */
  if (!thread) {
    return (
      <div className="enter" role="status">
        <h1 tabIndex={-1} className="outline-none text-2xl font-bold">Opening your message</h1>
        <div className="mt-6 space-y-3" aria-hidden>
          <div className="shimmer h-7 w-11/12 rounded-md" />
          <div className="shimmer h-7 w-full rounded-md" />
          <div className="shimmer h-7 w-2/3 rounded-md" />
        </div>
      </div>
    );
  }

  /* ---- sent: the conversation ---- */
  if (thread.stage === "sent" && thread.sent) {
    return (
      <div className="enter">
        <p className="inline-flex items-center gap-2 rounded-full bg-ok-wash px-3 py-1 text-sm font-semibold text-ok">
          <Check aria-hidden className="size-4" /> Sent to {deskName}
        </p>
        {showsEmergencyNotice("sent", thread.needsLiveHelp) && (
          <Notice tone="stop" title="This line cannot take emergencies" className="mt-4">
            <p className="flex items-start gap-2">
              <PhoneCall aria-hidden className="mt-1 size-4 shrink-0" />
              <span>Your message mentions one. It was sent, but nobody watches this line all the time, and a machine translation is not safe for it. Text 911 or call through your video relay service now.</span>
            </p>
          </Notice>
        )}
        <h1 tabIndex={-1} className="outline-none mt-3 text-2xl font-bold">Your message</h1>
        <div className="mt-3 grid gap-4 sm:grid-cols-[11rem_1fr]">
          <video src={thread.media} controls playsInline muted className="aspect-[4/3] w-full rounded-xl bg-foreground object-contain" />
          <div>
            <p className="text-lg leading-relaxed">{thread.sent.text || <span className="text-muted-foreground">(video only)</span>}</p>
            {thread.sent.note && <p className="mt-2 text-muted-foreground">Typed note: {thread.sent.note}</p>}
            <p className="tabular mt-2 text-sm text-muted-foreground">Sent at {clock(thread.sent.at)}. Your video goes with the text, so staff can check it.</p>
          </div>
        </div>

        <h2 className="mt-9 text-xl font-bold">Replies</h2>
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="text-muted-foreground" role="status">
            {paused ? "This page has stopped looking for a reply by itself." : "This page looks for a reply by itself for ten minutes."}
          </p>
          <Button variant={paused ? "default" : "outline"} className={cn("h-11 px-4 text-base", !paused && "bg-card")} onClick={onCheck}>
            <RotateCcw aria-hidden /> Check for a reply
          </Button>
        </div>
        {thread.replies.length === 0 ? (
          <div className="mt-3 rounded-xl border border-dashed bg-card p-5">
            <p className="font-semibold">No reply yet</p>
            <p className="mt-1 text-muted-foreground">Keep this page, or save its link. The reply will show here in English and in ASL.</p>
            <CopyLink />
          </div>
        ) : (
          <ul className="mt-3 space-y-5">
            {thread.replies.map((r) => (
              <li key={r.id} className="enter rounded-xl border bg-card p-4">
                <p className="tabular text-sm text-muted-foreground">
                  {deskName} · {clock(r.at)}
                </p>
                <div className="mt-2 grid gap-4 sm:grid-cols-[minmax(0,21rem)_1fr]">
                  {r.asl === "ready" && r.genId && <AslVideo genId={r.genId} autoPlay />}
                  {r.asl === "checking" && (
                    <div className="w-full max-w-[21rem]" role="status">
                      <div className="shimmer flex aspect-[4/3] items-end rounded-lg p-3 ring-1 ring-teal/50">
                        <span className="rounded bg-card/90 px-2 py-1 text-sm font-medium text-teal-ink">ASL video coming. We are checking it first.</span>
                      </div>
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="text-lg leading-relaxed">{r.text}</p>
                    {r.asl === "ready" && r.unclear.length > 0 && (
                      <div className="pop mt-3 rounded-lg border border-flag bg-flag-wash p-3">
                        <p className="flex items-center gap-2 font-semibold text-flag-ink">
                          <TriangleAlert aria-hidden className="size-4 shrink-0" /> The video may not show this clearly
                        </p>
                        <ul className="mt-2 flex flex-wrap gap-2">
                          {r.unclear.map((d) => (
                            <li key={d} className="tabular rounded-md border border-flag bg-card px-2.5 py-1 text-lg font-semibold">
                              {d}
                            </li>
                          ))}
                        </ul>
                        <p className="mt-2 text-sm text-flag-ink">The written reply is the correct one.</p>
                      </div>
                    )}
                    {r.videoFailed && <p className="mt-2 text-sm text-muted-foreground">The ASL video could not be made. This reply is in writing only.</p>}
                    {r.asl === "ready" && !r.checked && <p className="mt-2 text-sm text-muted-foreground">This video was not checked. The written reply is the correct one.</p>}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
        <Button variant="outline" className="mt-8 h-12 bg-card px-5 text-base" onClick={onAgain}>
          <Video aria-hidden /> Sign another message
        </Button>
      </div>
    );
  }

  /* ---- review: nothing has been sent yet ---- */
  const verdict = thread.gate?.verdict ?? "resign";
  const translation = thread.translation;

  if (verdict === "resign" || !translation) {
    return (
      <div className="enter">
        <h1 tabIndex={-1} className="outline-none text-2xl font-bold">We could not read this video</h1>
        <p className="mt-2 text-lg text-muted-foreground">
          {thread.gate?.reasons[0]?.message ?? "No signing was recognized."} Nothing was sent.
        </p>
        <video src={thread.media} controls playsInline muted className="mt-4 aspect-[4/3] w-full max-w-xs rounded-xl bg-foreground object-contain" />
        <Notice tone="teal" title="What usually helps" className="mt-5">
          <ul className="list-disc space-y-0.5 pl-5">
            {TIPS.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </Notice>
        <div className="mt-5 flex flex-wrap gap-3">
          <Button className="h-12 px-6 text-base" onClick={onAgain}>
            <RotateCcw aria-hidden /> Sign again
          </Button>
          <Button variant="outline" className="h-12 bg-card px-5 text-base" onClick={() => setEditing((v) => !v)}>
            <PencilLine aria-hidden /> Type it instead
          </Button>
        </div>
        {editing && (
          <form
            className="pop mt-5"
            onSubmit={(e) => {
              e.preventDefault();
              act({ action: "send", text, name, contact });
            }}
          >
            <Label htmlFor="typed" className="text-base">
              Your message in English
            </Label>
            <Textarea id="typed" value={text} onChange={(e) => setText(e.target.value)} rows={4} className="mt-1.5 bg-card text-base" />
            <p className="mt-1 text-sm text-muted-foreground">The video is sent with it, marked as not translated.</p>
            <Button type="submit" disabled={busy || !text.trim()} className="mt-3 h-12 px-6 text-base">
              Send typed message
            </Button>
          </form>
        )}
      </div>
    );
  }

  const check = verdict === "check";
  // When the model is plainly unsure, recording again is the better first choice.
  const weak = thread.gate?.reasons.some((r) => r.code === "low_confidence" || r.code === "partial_coverage") ?? false;
  return (
    <div className="enter">
      <h1 tabIndex={-1} className="outline-none text-2xl font-bold">This is what we understood</h1>
      <p className="mt-1 text-muted-foreground">Nothing has been sent yet. Check it first.</p>

      <video src={thread.media} controls playsInline muted className="mt-4 aspect-[16/9] w-full max-w-sm rounded-xl bg-foreground object-contain" aria-label="Your recording" />
      {thread.sample && <SampleCredit sample={thread.sample} />}

      <div className={cn("mt-4 rounded-2xl border-2 bg-card p-5", check ? "border-flag" : "border-teal")}>
        {editing ? (
          <>
            <Label htmlFor="fix" className="sr-only">
              Fix the words
            </Label>
            <Textarea id="fix" autoFocus value={text} onChange={(e) => setText(e.target.value)} rows={5} className="bg-card text-lg leading-relaxed" />
          </>
        ) : (
          <p className="text-xl leading-relaxed sm:text-2xl sm:leading-relaxed">{text.trim() || translation.text}</p>
        )}
        {/* Model and score are shown for the demo's sample clips only. A signer needs the words, not the numbers. */}
        {thread.sample && (
          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line pt-3 text-sm text-muted-foreground">
            <Confidence value={translation.confidence} className="text-foreground" />
            <span>
              {modelName(translation.model)}
              {translation.recorded && ", recorded response"}
            </span>
            {thread.attempts.length > 1 && <span>second attempt</span>}
          </div>
        )}
      </div>

      {check && (
        <Notice tone="flag" title="Please check this carefully" className="pop mt-4">
          <ul className="list-disc pl-5">
            {thread.gate?.reasons.map((r) => (
              <li key={r.code}>{r.message}</li>
            ))}
          </ul>
          <p className="mt-1.5">If it is wrong, sign again or fix the words. If you send it, the desk is told to check your video.</p>
        </Notice>
      )}

      {showsEmergencyNotice("review", needsLiveHelp) && (
        <Notice tone="stop" title="This line cannot take emergencies" className="pop mt-4">
          <p className="flex items-start gap-2">
            <PhoneCall aria-hidden className="mt-1 size-4 shrink-0" />
            <span>Your message mentions one. Nobody watches this line all the time, and a machine translation is not safe for it. Text 911 or call through your video relay service now.</span>
          </p>
        </Notice>
      )}

      {details.length > 0 && !editing && (
        <div className="mt-4">
          <p className="text-base font-semibold">Are these right?</p>
          <ul className="mt-2 flex flex-wrap gap-2">
            {details.map((d, i) => (
              <li key={`${d.index}-${i}`} className="tabular rounded-md border border-flag bg-flag-wash px-2.5 py-1 text-base font-semibold text-flag-ink">
                {d.text}
              </li>
            ))}
          </ul>
        </div>
      )}

      {thread.signback && (
        <div className="pop mt-5">
          <AslVideo genId={thread.signback.genId} autoPlay label="Your message, signed back" />
          <p className="mt-2 max-w-[21rem] text-sm text-muted-foreground">An avatar signs the English above. It can sign a day or a number unclearly. The desk gets the English and your own video.</p>
        </div>
      )}

      <div className="mt-5">
        <Label htmlFor="who" className="text-sm">
          Your name, so the desk knows who is writing <span className="font-normal text-muted-foreground">(optional)</span>
        </Label>
        <Input id="who" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={60} className="mt-1.5 h-11 max-w-xs bg-card text-base" />
        <Label htmlFor="reach" className="mt-3 block text-sm">
          How the desk can reach you: videophone number or email <span className="font-normal text-muted-foreground">(optional)</span>
        </Label>
        <Input id="reach" value={contact} onChange={(e) => setContact(e.target.value)} maxLength={120} className="mt-1.5 h-11 max-w-xs bg-card text-base" />
      </div>

      <div className="mt-5 flex flex-wrap gap-3">
        {weak && !editing && (
          <Button className="h-12 px-6 text-base" onClick={onAgain}>
            <RotateCcw aria-hidden /> Sign again
          </Button>
        )}
        <Button variant={weak && !editing ? "outline" : "default"} disabled={busy || !text.trim()} className={cn("h-12 px-6 text-base", weak && !editing && "bg-card")} onClick={() => act({ action: "send", text, name, contact })}>
          <Check aria-hidden /> {editing ? "Send my words" : check ? "Send it anyway" : "Yes, send it"}
        </Button>
        {!thread.signback && !replay && (
          <Button variant="outline" disabled={busy} className="h-12 border-teal bg-teal-wash px-5 text-base hover:bg-teal-wash/70" onClick={() => act({ action: "signback", text })}>
            <Hand aria-hidden /> Watch it signed back
          </Button>
        )}
        <Button variant="outline" className="h-12 bg-card px-5 text-base" onClick={() => setEditing((v) => !v)}>
          <PencilLine aria-hidden /> {editing ? "Done fixing" : "Fix the words"}
        </Button>
        {!(weak && !editing) && (
          <Button variant="ghost" className="h-12 px-4 text-base" onClick={onAgain}>
            <RotateCcw aria-hidden /> Sign again
          </Button>
        )}
      </div>
    </div>
  );
}

function CopyLink() {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="outline"
      className="mt-3 h-10 bg-card"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(window.location.href);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        } catch {
          toast.error("Could not copy. You can copy the address from your browser.");
        }
      }}
    >
      {copied ? <Check aria-hidden /> : null}
      {copied ? "Link copied" : "Copy the link to this page"}
    </Button>
  );
}
