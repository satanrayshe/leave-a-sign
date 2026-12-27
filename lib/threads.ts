/**
 * A thread is never stored as a record. It is rebuilt from an append-only list of
 * events, which doubles as the audit trail the desk sees.
 */
import { missingDetails } from "./pipeline/readback";
import type { Segment } from "./signspeak";
import { gate, type GateResult } from "./pipeline/gate";
import { toSentences, sentencesToText, type Sentence } from "./pipeline/postprocess";
import { DEFAULT_DEPARTMENTS, triage, type Topic, type Triage, type Urgency } from "./pipeline/triage";

export type DeskStatus = "new" | "open" | "replied" | "closed";

export interface MediaRef {
  /** Path in the store, or a path under /public for bundled sample clips. */
  path: string;
  bundled?: boolean;
  mime: string;
  bytes?: number;
}

export interface SampleInfo {
  id?: string;
  title: string;
  publisher: string;
  licence: string;
  page: string;
  note?: string;
  /** "avatar": computer-generated signing from a written script. Every current sample is one; "person" remains for messages stored by earlier versions. */
  signer?: "avatar" | "person";
  /** The English script an avatar clip was generated from. */
  script?: string;
}

interface Base {
  /** Milliseconds since epoch. */
  at: number;
  threadId: string;
}

export type ThreadEvent =
  | (Base & { type: "thread.created"; lineId: string; from: { name: string; contact: string }; source: "camera" | "upload" | "sample"; media: MediaRef; agreedAt?: number; sample?: SampleInfo; live?: boolean })
  | (Base & { type: "translation.requested"; jobId: string; model: string; hint: boolean; recorded?: boolean })
  | (Base & { type: "translation.completed"; jobId: string; model: string; text: string; confidence: number | null; segments: Segment[]; inputSeconds: number | null })
  | (Base & { type: "translation.failed"; jobId: string; model: string; code: string; message: string })
  | (Base & { type: "signer.sent"; text: string; edited: boolean; note: string; name?: string; contact?: string })
  | (Base & { type: "signback.requested"; genId: string; text: string })
  | (Base & { type: "desk.corrected"; sentenceIndex: number; segmentId: string; text: string; feedbackSent: boolean })
  | (Base & { type: "desk.triaged"; topic?: Topic; urgency?: Urgency; department?: string })
  | (Base & { type: "desk.status"; status: DeskStatus })
  | (Base & { type: "desk.note"; text: string })
  | (Base & { type: "desk.replied"; replyId: string; text: string; genId: string | null })
  | (Base & { type: "reply.video_failed"; replyId: string })
  | (Base & { type: "readback.requested"; replyId: string; jobId: string; model: string })
  | (Base & { type: "readback.finished"; replyId: string; text: string | null; confidence: number | null })
  | (Base & { type: "signer.read"; replyId: string })
  | (Base & { type: "thread.deleted" });

export type AttemptOutcome = "running" | "ok" | "empty" | "failed";

export interface Attempt {
  jobId: string;
  model: string;
  outcome: AttemptOutcome;
  hint: boolean;
  /** True when the answer is a recorded IRIS 5 response for a bundled sample, not a new call. */
  recorded: boolean;
  requestedAt: number;
  finishedAt?: number;
  text?: string;
  confidence?: number | null;
  segments?: Segment[];
  inputSeconds?: number | null;
  error?: { code: string; message: string };
}

export interface Reply {
  id: string;
  at: number;
  text: string;
  /** Sign-Speak generation id for the signing-avatar video, if one was requested. */
  genId: string | null;
  readAt?: number;
  /** The avatar video was asked for and Sign-Speak could not make it. The reply stands as text. */
  videoFailed?: boolean;
  /** IRIS 5's translation of the ASL reply video, to check that the signed version carries the details. */
  readback?: { state: "running" | "done" | "failed"; jobId: string; model: string; text?: string; confidence?: number | null; missing?: string[] };
}

export interface TimelineItem {
  at: number;
  who: "signer" | "desk" | "system";
  label: string;
  detail?: string;
}

export interface Thread {
  id: string;
  lineId: string;
  createdAt: number;
  updatedAt: number;
  /** When the signer agreed to Sign-Speak's end-user terms. Without it no video or text of theirs is sent there. */
  agreedAt?: number;
  from: { name: string; contact: string };
  source: "camera" | "upload" | "sample";
  media: MediaRef;
  sample?: SampleInfo;
  /** A sample that the visitor asked to run on the live API. */
  live: boolean;
  attempts: Attempt[];
  /** The attempt whose result is being used, once one has produced text. */
  translation?: { model: string; confidence: number | null; inputSeconds: number | null; sentences: Sentence[]; text: string; rawText: string; recorded: boolean };
  gate?: GateResult;
  /** translating: a job is running. review: waiting for the signer. sent: at the desk. */
  stage: "translating" | "review" | "sent";
  sent?: { at: number; text: string; edited: boolean; note: string };
  signback?: { genId: string; text: string };
  /** Staff corrections by sentence index. */
  corrections: Record<number, { text: string; at: number; feedbackSent: boolean }>;
  /** The message as the desk should read it: the signer's approved words with staff corrections applied. */
  message: string;
  triage: Triage & { manual: boolean };
  status: DeskStatus;
  notes: Array<{ at: number; text: string }>;
  replies: Reply[];
  timeline: TimelineItem[];
  deleted: boolean;
}

const pct = (c: number | null | undefined) => (c === null || c === undefined ? "no score" : `${Math.round(c * 100)}%`);

/** Fold events (in time order) into the current state of one thread. */
export function buildThread(events: ThreadEvent[], departments: Partial<Record<Topic, string>> = {}): Thread | null {
  const sorted = [...events].sort((a, b) => a.at - b.at);
  const first = sorted.find((e) => e.type === "thread.created");
  if (!first || first.type !== "thread.created") return null;

  const t: Thread = {
    id: first.threadId,
    lineId: first.lineId,
    createdAt: first.at,
    updatedAt: first.at,
    agreedAt: first.agreedAt,
    from: first.from,
    source: first.source,
    media: first.media,
    sample: first.sample,
    live: Boolean(first.live),
    attempts: [],
    stage: "translating",
    corrections: {},
    message: "",
    triage: { ...triage("", departments), manual: false },
    status: "new",
    notes: [],
    replies: [],
    timeline: [],
    deleted: false,
  };
  const manual: { topic?: Topic; urgency?: Urgency; department?: string } = {};

  for (const e of sorted) {
    t.updatedAt = Math.max(t.updatedAt, e.at);
    switch (e.type) {
      case "thread.created":
        t.timeline.push({ at: e.at, who: "signer", label: e.source === "sample" ? "Sample clip added" : e.source === "upload" ? "Video uploaded" : "Video recorded" });
        break;
      case "translation.requested":
        if (!t.attempts.some((a) => a.jobId === e.jobId)) {
          t.attempts.push({ jobId: e.jobId, model: e.model, outcome: "running", hint: e.hint, recorded: Boolean(e.recorded), requestedAt: e.at });
          t.timeline.push({ at: e.at, who: "system", label: e.recorded ? `Recorded ${e.model} response looked up` : `Sent to ${e.model}`, detail: e.hint ? "with the desk's vocabulary hint" : undefined });
        }
        break;
      case "translation.completed": {
        const a = t.attempts.find((x) => x.jobId === e.jobId);
        if (!a || a.outcome !== "running") break;
        Object.assign(a, { model: e.model, outcome: e.text.trim() ? "ok" : "empty", finishedAt: e.at, text: e.text, confidence: e.confidence, segments: e.segments, inputSeconds: e.inputSeconds });
        t.timeline.push({ at: e.at, who: "system", label: e.text.trim() ? `${e.model} translated it` : `${e.model} recognized nothing`, detail: e.text.trim() ? `confidence ${pct(e.confidence)}` : undefined });
        break;
      }
      case "translation.failed": {
        const a = t.attempts.find((x) => x.jobId === e.jobId);
        if (!a || a.outcome !== "running") break;
        Object.assign(a, { outcome: "failed", finishedAt: e.at, error: { code: e.code, message: e.message } });
        t.timeline.push({ at: e.at, who: "system", label: `${e.model} could not process the video`, detail: e.code });
        break;
      }
      case "signer.sent":
        if (!t.sent) {
          t.sent = { at: e.at, text: e.text, edited: e.edited, note: e.note };
          if (e.name) t.from = { ...t.from, name: e.name };
          if (e.contact) t.from = { ...t.from, contact: e.contact };
          t.timeline.push({ at: e.at, who: "signer", label: e.edited ? "Signer fixed the words and sent" : "Signer approved and sent" });
        }
        break;
      case "signback.requested":
        t.signback = { genId: e.genId, text: e.text };
        t.timeline.push({ at: e.at, who: "signer", label: "Signer asked to see it signed back" });
        break;
      case "desk.corrected":
        t.corrections[e.sentenceIndex] = { text: e.text, at: e.at, feedbackSent: e.feedbackSent };
        t.timeline.push({ at: e.at, who: "desk", label: "Staff corrected a sentence", detail: e.feedbackSent ? "correction sent to Sign-Speak as feedback" : undefined });
        break;
      case "desk.triaged":
        Object.assign(manual, Object.fromEntries(Object.entries({ topic: e.topic, urgency: e.urgency, department: e.department }).filter(([, v]) => v !== undefined)));
        t.timeline.push({ at: e.at, who: "desk", label: "Staff changed the sorting", detail: [e.topic, e.urgency, e.department].filter(Boolean).join(", ") });
        break;
      case "desk.status":
        t.status = e.status;
        t.timeline.push({ at: e.at, who: "desk", label: `Marked ${e.status}` });
        break;
      case "desk.note":
        t.notes.push({ at: e.at, text: e.text });
        t.timeline.push({ at: e.at, who: "desk", label: "Internal note added" });
        break;
      case "desk.replied":
        if (!t.replies.some((r) => r.id === e.replyId)) {
          t.replies.push({ id: e.replyId, at: e.at, text: e.text, genId: e.genId });
          if (t.status !== "closed") t.status = "replied";
          t.timeline.push({ at: e.at, who: "desk", label: e.genId ? "Reply sent with ASL video" : "Reply sent as text" });
        }
        break;
      case "reply.video_failed": {
        const r = t.replies.find((x) => x.id === e.replyId);
        if (r?.genId) {
          r.genId = null;
          r.videoFailed = true;
          t.timeline.push({ at: e.at, who: "system", label: "The ASL video could not be made. The reply was sent as text." });
        }
        break;
      }
      case "readback.requested": {
        const r = t.replies.find((x) => x.id === e.replyId);
        if (r && !r.readback) r.readback = { state: "running", jobId: e.jobId, model: e.model };
        break;
      }
      case "readback.finished": {
        const r = t.replies.find((x) => x.id === e.replyId);
        if (r?.readback?.state === "running") {
          const text = (e.text ?? "").trim();
          const missing = text ? missingDetails(r.text, text) : [];
          r.readback = text ? { ...r.readback, state: "done", text, confidence: e.confidence, missing } : { ...r.readback, state: "failed" };
          t.timeline.push({ at: e.at, who: "system", label: !text ? "The ASL reply could not be read back" : missing.length ? "Read-back of the ASL reply is missing details" : "Read-back of the ASL reply matches", detail: missing.length ? missing.join(", ") : undefined });
        }
        break;
      }
      case "signer.read": {
        const r = t.replies.find((x) => x.id === e.replyId);
        if (r && !r.readAt) {
          r.readAt = e.at;
          t.timeline.push({ at: e.at, who: "signer", label: "Signer opened the reply" });
        }
        break;
      }
      case "thread.deleted":
        t.deleted = true;
        break;
    }
  }

  const good = t.attempts.find((a) => a.outcome === "ok");
  const running = t.attempts.some((a) => a.outcome === "running");
  if (good) {
    const sentences = toSentences(good.segments ?? []);
    const text = sentences.length ? sentencesToText(sentences) : (good.text ?? "").trim();
    t.translation = { model: good.model, confidence: good.confidence ?? null, inputSeconds: good.inputSeconds ?? null, sentences, text, rawText: good.text ?? "", recorded: good.recorded };
    t.gate = gate({ status: "completed", text, confidence: good.confidence ?? null, durationSec: good.inputSeconds, segments: good.segments ?? [], secondOpinion: t.attempts.indexOf(good) > 0 });
  } else if (!running && t.attempts.length > 0) {
    const last = t.attempts[t.attempts.length - 1];
    t.gate = gate({ status: last.outcome === "failed" ? "failed" : "completed", text: "", confidence: null, segments: [] });
    // Replay mode has its own, more useful explanation than "the job failed".
    if (last.error?.code === "replay_mode") t.gate.reasons = [{ code: "job_failed", message: last.error.message }];
    if (last.error?.code === "media_too_long") t.gate.reasons = [{ code: "job_failed", message: `${last.error.message} Please send a shorter message, or split it in two.` }];
    if (last.error?.code === "media_unreadable") t.gate.reasons = [{ code: "job_failed", message: `${last.error.message} Record it again here, or upload an MP4 or WebM file.` }];
    if (last.error?.code === "unsupported_media") t.gate.reasons = [{ code: "job_failed", message: "This video file could not be opened. Record it again here, or upload an MP4 file." }];
  }

  t.stage = t.sent ? "sent" : good || (!running && t.attempts.length > 0) ? "review" : "translating";

  if (t.sent) {
    if (!t.sent.edited && t.translation && t.translation.sentences.length) {
      t.message = t.translation.sentences.map((s, i) => t.corrections[i]?.text ?? s.text).join(" ");
    } else {
      t.message = t.corrections[0]?.text ?? t.sent.text;
    }
  } else {
    t.message = t.translation?.text ?? "";
  }

  const auto = triage([t.message, t.sent?.note ?? ""].join(" ").trim(), departments);
  const topic = manual.topic ?? auto.topic;
  t.triage = {
    ...auto,
    topic,
    urgency: manual.urgency ?? auto.urgency,
    department: manual.department ?? departments[topic] ?? DEFAULT_DEPARTMENTS[topic],
    needsLiveHelp: (manual.urgency ?? auto.urgency) === "emergency",
    manual: Object.keys(manual).length > 0,
  };
  return t;
}

/** Group a flat list of events by thread and build each one. */
export function buildThreads(events: ThreadEvent[], departments: Partial<Record<Topic, string>> = {}): Thread[] {
  const byThread = new Map<string, ThreadEvent[]>();
  for (const e of events) {
    const list = byThread.get(e.threadId);
    if (list) list.push(e);
    else byThread.set(e.threadId, [e]);
  }
  const out: Thread[] = [];
  for (const list of byThread.values()) {
    const t = buildThread(list, departments);
    if (t && !t.deleted) out.push(t);
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}
