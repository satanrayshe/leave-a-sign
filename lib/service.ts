/**
 * Everything the routes do, in one place: the signer's side, the desk's side, and the
 * calls to Sign-Speak. Routes only parse input and call these.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { changeDesk, DEFAULT_MODEL, getDeskByLine, getDeskDoc, READBACK_MODEL, type Desk, type DeskDoc } from "./desk";
import { videoSeconds } from "./duration";
import { randomId } from "./ids";
import { assertBudget, BudgetError } from "./budget";
import { LIMITS, LimitError, spend, type Billable } from "./limits";
import { nextModel } from "./pipeline/ladder";
import { createReplay } from "./replay";
import { sampleById, SAMPLES } from "./samples";
import { createSignSpeak, SignSpeakError, type MediaInput, type Segment, type SignSpeak } from "./signspeak";
import { getStore } from "./store";
import { StorageDown, type Store, type UploadTarget } from "./store/types";
import { buildThread, buildThreads, type DeskStatus, type Thread, type ThreadEvent } from "./threads";
import { NOT_AGREED } from "./terms";
import recorded from "./fixtures/recorded.json";
import type { Topic, Urgency } from "./pipeline/triage";

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

let api: SignSpeak | null = null;
export const isReplay = () => !process.env.SIGN_SPEAK_API_KEY;
export function getApi(): SignSpeak {
  if (!api) api = process.env.SIGN_SPEAK_API_KEY ? createSignSpeak({ apiKey: process.env.SIGN_SPEAK_API_KEY }) : createReplay();
  return api;
}
/** Tests swap in their own client and store. */
export function setApiForTests(next: SignSpeak | null) {
  api = next;
}

export interface Ctx {
  store: Store;
  api: SignSpeak;
  /** Hashed visitor address, for the daily allowance. */
  visitor: string;
  /** Public origin of this deployment, so Sign-Speak can fetch bundled sample clips. */
  origin: string;
  now: () => number;
  /** How old a copy of a document this request accepts. A page that polls can take one a few seconds old. */
  maxAgeMs?: number;
  /** The newest revision of the desk this page has already seen. It is never answered from an older copy. */
  minRev?: number;
  /** The newest revision this request has read or written. Sent back with the answer. */
  rev?: number;
}

/** Said in place of "does not exist" while storage is refusing requests and nothing saved can be read. */
const STORAGE_OFF = "This demo's storage is not available right now, so saved desks and messages cannot be opened. You can open a temporary desk from the home page: the sample messages still work.";

export function ctx(visitor: string, origin: string): Ctx {
  return { store: getStore(), api: getApi(), visitor, origin, now: Date.now };
}

const replay = createReplay();

/** Every live, billable call passes here first: the spending cap, then the visitor's daily count. */
async function charge(c: Ctx, kind: Billable, job?: string): Promise<void> {
  await assertBudget(c.api, c.now());
  await spend(c.store, kind, c.visitor, c.now(), job);
}

const MIME_EXT: Record<string, string> = { "video/webm": "webm", "video/mp4": "mp4", "video/quicktime": "mov" };
/**
 * Events that record what happened to one job. Two requests can both see the same job
 * finish (a page asks every few seconds, and may be answered by different servers), so
 * these are written once.
 */
function onceKey(e: ThreadEvent): string | null {
  switch (e.type) {
    case "translation.requested":
    case "translation.completed":
    case "translation.failed":
      return `${e.type}:${e.threadId}:${e.jobId}:${e.model}`;
    case "readback.requested":
    case "readback.finished":
    case "reply.video_failed":
      return `${e.type}:${e.threadId}:${e.replyId}`;
    default:
      return null;
  }
}

/**
 * Adds events to the desk's document in one write. The write is refused if the document
 * changed since it was read, and is then worked out again from the newer copy, so what is
 * checked here is checked against what is really stored.
 */
async function append(c: Ctx, deskId: string, ...events: ThreadEvent[]): Promise<void> {
  if (events.length === 0) return;
  await change(c, deskId, (doc) => {
    const have = new Set(doc.events.map(onceKey));
    const fresh = events.filter((e) => {
      const key = onceKey(e);
      return key === null || !have.has(key);
    });
    return fresh.length ? { ...doc, events: [...doc.events, ...fresh] } : null;
  });
}

/** Changes the desk's document and notes its new revision, which goes back to the page with the answer. */
async function change(c: Ctx, deskId: string, fn: (doc: DeskDoc) => DeskDoc | null): Promise<void> {
  const doc = await changeDesk(c.store, deskId, fn);
  if (!doc) throw gone(c, "This desk does not exist.");
  c.rev = Math.max(c.rev ?? 0, doc.rev ?? 0);
}

/** "Does not exist" is only true while storage answers. While it does not, say that, and as an error worth trying again. */
const gone = (c: Ctx, message: string) => (c.store.degraded?.() ? new HttpError(503, STORAGE_OFF) : new HttpError(404, message));

/* ---------- sample threads that every new desk starts with ---------- */

type Recorded = { model: string; status: string; text: string | null; confidence: number | null; segments: Segment[]; usage: { input_seconds: number } | null };
const table = recorded as unknown as Record<string, Record<string, Recorded>>;


/**
 * Sample messages already "sent" to a new desk, built from recorded IRIS 5 responses.
 * They are not stored: they are derived from the desk's creation time on every read.
 */
export function seededEvents(desk: Desk): ThreadEvent[] {
  const out: ThreadEvent[] = [];
  SAMPLES.filter((s) => s.seeded).forEach((s, i) => {
    const r = table[s.id]?.[DEFAULT_MODEL] ?? table[s.id]?.["iris.5.glance"];
    if (!r || r.status !== "completed") return;
    const threadId = `sample-${s.id}`;
    // Where the script and the translation differ, the sample shows the signer fixing it.
    const sentText = s.fix ? (r.text ?? "").replace(s.fix[0], s.fix[1]) : (r.text ?? "");
    const at = desk.createdAt - (i + 1) * 47 * 60_000;
    out.push(
      { type: "thread.created", at, threadId, lineId: desk.lineId, from: { name: `Sample: ${s.title}`, contact: "" }, source: "sample", media: { path: `/samples/${s.id}.mp4`, bundled: true, mime: "video/mp4" }, sample: s },
      { type: "translation.requested", at: at + 1000, threadId, jobId: `seed-${s.id}`, model: r.model, hint: false, recorded: true },
      { type: "translation.completed", at: at + 28_000, threadId, jobId: `seed-${s.id}`, model: r.model, text: r.text ?? "", confidence: r.confidence, segments: r.segments, inputSeconds: r.usage?.input_seconds ?? null },
      { type: "signer.sent", at: at + 55_000, threadId, text: sentText, edited: sentText !== (r.text ?? ""), note: "" },
    );
  });
  return out;
}

/* ---------- reading ---------- */

async function storedEvents(c: Ctx, deskId: string, threadId?: string): Promise<ThreadEvent[]> {
  const events = (await deskDoc(c, deskId))?.events ?? [];
  return threadId ? events.filter((e) => e.threadId === threadId) : events;
}

async function deskDoc(c: Ctx, deskId: string): Promise<DeskDoc | null> {
  const doc = await getDeskDoc(c.store, deskId, c.maxAgeMs, c.minRev);
  if (doc) c.rev = Math.max(c.rev ?? 0, doc.rev ?? 0);
  return doc;
}

/** A recording that was never sent is removed after this long. */
export const UNSENT_KEPT_MS = 24 * 60 * 60 * 1000;

export async function listThreads(c: Ctx, desk: Desk): Promise<Thread[]> {
  const events = [...seededEvents(desk), ...(await storedEvents(c, desk.deskId))];
  const threads = buildThreads(events, desk.departments);
  // Recordings the signer never sent are not the desk's to keep.
  const stale = threads.filter((t) => !t.sent && !t.media.bundled && c.now() - t.createdAt > UNSENT_KEPT_MS);
  if (stale.length === 0) return threads;
  await removeThreads(c, desk, stale);
  return threads.filter((t) => !stale.includes(t));
}

export async function loadThread(c: Ctx, desk: Desk, threadId: string): Promise<Thread> {
  const seeded = seededEvents(desk).filter((e) => e.threadId === threadId);
  let thread = buildThread([...seeded, ...(await storedEvents(c, desk.deskId, threadId))], desk.departments);
  if (!thread && c.maxAgeMs) {
    // Not in the copy this server had in memory: it may have been made a moment ago through another server.
    const fresh: Ctx = { ...c, maxAgeMs: 0 };
    thread = buildThread([...seeded, ...(await storedEvents(fresh, desk.deskId, threadId))], desk.departments);
    c.rev = Math.max(c.rev ?? 0, fresh.rev ?? 0);
  }
  if (!thread || thread.deleted) throw gone(c, "This message does not exist, or it was deleted.");
  return thread;
}

export async function requireDesk(c: Ctx, deskId: string): Promise<Desk> {
  const desk = (await deskDoc(c, deskId))?.desk;
  if (!desk) throw gone(c, "This desk does not exist.");
  return desk;
}

export async function requireLine(c: Ctx, lineId: string): Promise<Desk> {
  const desk = await getDeskByLine(c.store, lineId, c.maxAgeMs, c.minRev);
  if (!desk) throw gone(c, "This link does not lead to a desk.");
  return desk;
}

export async function mediaUrl(c: Ctx, thread: Thread): Promise<string> {
  if (thread.media.bundled) return thread.media.path;
  try {
    return await c.store.readUrl(thread.media.path, 30 * 60);
  } catch (e) {
    if (e instanceof StorageDown) return "";
    throw e;
  }
}

/* ---------- the signer's side ---------- */

export interface StartInput {
  name?: string;
  contact?: string;
  source: "camera" | "upload" | "sample";
  mime?: string;
  bytes?: number;
  sampleId?: string;
  /** For a sample: call the live API instead of looking up the recorded response. */
  live?: boolean;
  /** The signer ticked the agreement to Sign-Speak's end-user terms. Nothing starts without it. */
  agreed?: boolean;
}

export async function startThread(c: Ctx, desk: Desk, input: StartInput): Promise<{ threadId: string; upload: UploadTarget | null }> {
  if (input.agreed !== true) throw new HttpError(400, NOT_AGREED);
  const threadId = randomId(16);
  const from = { name: (input.name ?? "").trim().slice(0, 60), contact: (input.contact ?? "").trim().slice(0, 120) };
  const at = c.now();

  if (input.source === "sample") {
    const sample = sampleById(input.sampleId ?? "");
    if (!sample) throw new HttpError(400, "Unknown sample clip.");
    await append(c, desk.deskId, { type: "thread.created", at, threadId, lineId: desk.lineId, from, source: "sample", media: { path: `/samples/${sample.id}.mp4`, bundled: true, mime: "video/mp4" }, sample, live: Boolean(input.live), agreedAt: at });
    return { threadId, upload: null };
  }

  const mime = (input.mime ?? "").split(";")[0].trim().toLowerCase();
  const ext = MIME_EXT[mime];
  if (!ext) throw new HttpError(415, "Please use a WebM, MP4 or MOV video.");
  if (!input.bytes || input.bytes <= 0) throw new HttpError(400, "The video is empty.");
  if (input.bytes > LIMITS.maxUploadBytes) throw new HttpError(413, `The video is too large. The limit is ${Math.round(LIMITS.maxUploadBytes / 1024 / 1024)} MB.`);

  // The signer's browser sees this path, so it is built from the public line id, never the desk's private id.
  // Each new recording is also a chance to clear out ones that were never sent.
  await listThreads(c, desk).catch(() => {});
  const mediaPath = `media/${desk.lineId}/${threadId}.${ext}`;
  const upload = await c.store.uploadTarget(mediaPath, { contentType: mime, maxBytes: LIMITS.maxUploadBytes });
  await append(c, desk.deskId, { type: "thread.created", at, threadId, lineId: desk.lineId, from, source: input.source, media: { path: mediaPath, mime, bytes: input.bytes }, agreedAt: at });
  return { threadId, upload };
}

async function signSpeakInput(c: Ctx, thread: Thread): Promise<MediaInput> {
  if (thread.media.bundled) {
    if (c.store.kind === "blob") return { url: new URL(thread.media.path, c.origin).toString() };
    const bytes = await fs.readFile(path.join(process.cwd(), "public", thread.media.path));
    return { data: bytes.toString("base64"), mime_type: thread.media.mime };
  }
  if (c.store.kind === "blob") return { url: await c.store.readUrl(thread.media.path, 15 * 60) };
  const bytes = await c.store.readBytes(thread.media.path);
  if (!bytes) throw new HttpError(409, "The video has not finished uploading.");
  return { data: bytes.toString("base64"), mime_type: thread.media.mime };
}

/** Bundled samples answer with their recorded IRIS 5 response unless the visitor asked for a live run. */
const usesRecording = (thread: Thread) => Boolean(thread.sample?.id) && !thread.live;

/** Records an attempt that never reached a paid job, with the reason the signer is shown. */
async function notSent(c: Ctx, desk: Desk, threadId: string, model: string, code: string, message: string): Promise<void> {
  const at = c.now();
  await append(c, desk.deskId, { type: "translation.requested", at, threadId, jobId: "not-sent", model, hint: false }, { type: "translation.failed", at: at + 1, threadId, jobId: "not-sent", model, code, message });
}

async function requestTranslation(c: Ctx, desk: Desk, thread: Thread, model: string): Promise<void> {
  const recorded = usesRecording(thread);
  if (recorded) {
    const job = await replay.createTranslation({ model, input: { url: "" }, metadata: { sample: thread.sample?.id }, idempotencyKey: thread.id });
    await append(c, desk.deskId, { type: "translation.requested", at: c.now(), threadId: thread.id, jobId: job.id, model: job.model, hint: false, recorded: true });
    return;
  }
  // No video goes to Sign-Speak unless the signer agreed to its end-user terms when starting this message.
  if (!thread.agreedAt) throw new HttpError(403, NOT_AGREED);
  await charge(c, "translate", `${thread.id}-${model}`);
  const hint = desk.vocabulary ? `${desk.name}. ${desk.vocabulary}` : "";
  let job;
  try {
    job = await c.api.createTranslation({
      model,
      input: await signSpeakInput(c, thread),
      hint: hint || undefined,
      metadata: thread.sample?.id ? { sample: thread.sample.id } : undefined,
      idempotencyKey: `${thread.id}-${model}`,
    });
  } catch (e) {
    // A request Sign-Speak refuses outright will be refused again: record it, so the page stops asking.
    const refused = e instanceof SignSpeakError && e.status >= 400 && e.status < 500 && e.status !== 429 && e.status !== 401 && e.status !== 403 && e.code !== "insufficient_credits" && e.code !== "quota_exceeded";
    if (!refused) throw e;
    await notSent(c, desk, thread.id, model, e.code, e.message);
    return;
  }
  await append(c, desk.deskId, { type: "translation.requested", at: c.now(), threadId: thread.id, jobId: job.id, model, hint: Boolean(hint) });
}

/**
 * Moves a thread forward: starts the translation, collects the finished Sign-Speak job,
 * and retries once on another model if the job failed. Safe to call as often as the page polls.
 */
export async function advanceThread(c: Ctx, desk: Desk, threadId: string): Promise<Thread> {
  let thread = await loadThread(c, desk, threadId);
  if (thread.stage === "sent") return thread;

  let changed = false;
  for (const attempt of thread.attempts.filter((a) => a.outcome === "running")) {
    const job = await (attempt.recorded ? replay : c.api).getTranslation(attempt.jobId);
    if (job.status === "completed") {
      await append(c, desk.deskId, { type: "translation.completed", at: c.now(), threadId, jobId: job.id, model: attempt.model, text: job.text ?? "", confidence: job.confidence, segments: job.segments, inputSeconds: job.usage?.input_seconds ?? null });
      changed = true;
    } else if (job.status === "failed" || job.status === "canceled") {
      await append(c, desk.deskId, { type: "translation.failed", at: c.now(), threadId, jobId: job.id, model: attempt.model, code: job.error?.code ?? job.status, message: job.error?.message ?? "The job did not finish." });
      changed = true;
    }
  }
  if (changed) thread = await loadThread(c, desk, threadId);

  const model = nextModel(desk.model, thread.attempts);
  if (model && !thread.translation) {
    if (!thread.media.bundled) {
      const size = await c.store.size(thread.media.path);
      if (size === null) return thread; // upload still in flight
      if (size > LIMITS.maxUploadBytes) throw new HttpError(413, "The video is too large.");
      // The length is read from the file itself, so the limit holds for uploads too.
      const bytes = await c.store.readBytes(thread.media.path);
      const seconds = bytes ? videoSeconds(bytes) : null;
      if (seconds === null || seconds > LIMITS.maxRecordSeconds + 3) {
        // Stopped here, before any paid call. The retry on another model would fail the same way.
        const message = seconds === null ? "We could not read this video's length, so it was not translated." : `This video is ${Math.round(seconds)} seconds long. The limit is ${LIMITS.maxRecordSeconds} seconds.`;
        await notSent(c, desk, threadId, model, seconds === null ? "media_unreadable" : "media_too_long", message);
        return loadThread(c, desk, threadId);
      }
    }
    await requestTranslation(c, desk, thread, model);
    thread = await loadThread(c, desk, threadId);
  }
  return thread;
}

export async function sendThread(c: Ctx, desk: Desk, threadId: string, input: { text: string; note?: string; name?: string; contact?: string }): Promise<Thread> {
  const thread = await loadThread(c, desk, threadId);
  if (thread.stage === "translating") throw new HttpError(409, "The translation is not ready yet.");
  if (thread.sent) return thread;
  const text = input.text.trim().slice(0, 4000);
  const note = (input.note ?? "").trim().slice(0, 1000);
  if (!text && !note) throw new HttpError(400, "There is nothing to send yet. Sign again, or type your message.");
  const edited = text !== (thread.translation?.text ?? "");
  const name = (input.name ?? "").trim().slice(0, 60);
  const contact = (input.contact ?? "").trim().slice(0, 120);
  await append(c, desk.deskId, { type: "signer.sent", at: c.now(), threadId, text, edited, note, name: name || undefined, contact: contact || undefined });
  return loadThread(c, desk, threadId);
}

async function generate(c: Ctx, desk: Desk, text: string, key: string, agreedAt: number | undefined): Promise<string> {
  if (!agreedAt) throw new HttpError(403, NOT_AGREED);
  await charge(c, "generate");
  const job = await c.api.createGeneration({ model: "slg.3.md", text: text.slice(0, 1500), avatar: desk.avatar, idempotencyKey: key });
  return job.id;
}

/** The signer asks to watch the English signed back before sending it. */
export async function signBack(c: Ctx, desk: Desk, threadId: string, text: string): Promise<Thread> {
  const thread = await loadThread(c, desk, threadId);
  const clean = text.trim();
  if (!clean) throw new HttpError(400, "There is no text to sign back.");
  if (thread.signback?.text === clean) return thread;
  // The key is derived from the text, so asking twice for the same words cannot bill twice.
  const genId = await generate(c, desk, clean, `signback-${threadId}-${createHash("sha256").update(clean).digest("hex").slice(0, 16)}`, thread.agreedAt);
  await append(c, desk.deskId, { type: "signback.requested", at: c.now(), threadId, genId, text: clean });
  return loadThread(c, desk, threadId);
}

export async function markRead(c: Ctx, desk: Desk, threadId: string): Promise<void> {
  const thread = await loadThread(c, desk, threadId);
  await append(c, desk.deskId, ...thread.replies.filter((r) => !r.readAt).map((r): ThreadEvent => ({ type: "signer.read", at: c.now(), threadId, replyId: r.id })));
}

/* ---------- the desk's side ---------- */

export async function correctSentence(c: Ctx, desk: Desk, threadId: string, sentenceIndex: number, text: string): Promise<Thread> {
  const thread = await loadThread(c, desk, threadId);
  const clean = text.trim().slice(0, 2000);
  if (!clean) throw new HttpError(400, "A correction cannot be empty.");
  const sentence = thread.translation?.sentences[sentenceIndex];
  const usesSentences = thread.sent && !thread.sent.edited && sentence;
  const segmentId = usesSentences ? sentence.ids[0] : "";
  let feedbackSent = false;
  // Corrections to the model's own words go back to Sign-Speak. Seeded samples have no live segment to rate.
  if (segmentId && !thread.attempts[0]?.jobId.startsWith("seed-")) {
    try {
      await c.api.sendFeedback({ segment_id: segmentId, rating: "bad", correction: clean });
      feedbackSent = true;
    } catch {
      feedbackSent = false;
    }
  }
  await append(c, desk.deskId, { type: "desk.corrected", at: c.now(), threadId, sentenceIndex: usesSentences ? sentenceIndex : 0, segmentId, text: clean, feedbackSent });
  return loadThread(c, desk, threadId);
}

export async function setTriage(c: Ctx, desk: Desk, threadId: string, patch: { topic?: Topic; urgency?: Urgency; department?: string }): Promise<Thread> {
  await loadThread(c, desk, threadId);
  await append(c, desk.deskId, { type: "desk.triaged", at: c.now(), threadId, ...patch });
  return loadThread(c, desk, threadId);
}

export async function setStatus(c: Ctx, desk: Desk, threadId: string, status: DeskStatus): Promise<Thread> {
  await loadThread(c, desk, threadId);
  await append(c, desk.deskId, { type: "desk.status", at: c.now(), threadId, status });
  return loadThread(c, desk, threadId);
}

export async function addNote(c: Ctx, desk: Desk, threadId: string, text: string): Promise<Thread> {
  await loadThread(c, desk, threadId);
  const clean = text.trim().slice(0, 1000);
  if (!clean) throw new HttpError(400, "The note is empty.");
  await append(c, desk.deskId, { type: "desk.note", at: c.now(), threadId, text: clean });
  return loadThread(c, desk, threadId);
}

export async function reply(c: Ctx, desk: Desk, threadId: string, text: string, withAsl: boolean): Promise<{ thread: Thread; aslError: string | null }> {
  const thread = await loadThread(c, desk, threadId);
  if (!thread.sent) throw new HttpError(409, "This message has not been sent to the desk.");
  const clean = text.trim().slice(0, 1500);
  if (!clean) throw new HttpError(400, "The reply is empty.");
  const replyId = randomId(10);
  let genId: string | null = null;
  let aslError: string | null = null;
  if (withAsl) {
    // The text reply always goes out. If the ASL video cannot be made, the desk is told why.
    try {
      genId = await generate(c, desk, clean, `reply-${replyId}`, desk.agreedAt);
    } catch (e) {
      aslError = !desk.agreedAt ? "This desk was opened before the Sign-Speak terms step was added. Open a new desk to send ASL replies." : e instanceof Error ? e.message : "The ASL video could not be made.";
    }
  }
  await append(c, desk.deskId, { type: "desk.replied", at: c.now(), threadId, replyId, text: clean, genId });
  return { thread: await loadThread(c, desk, threadId), aslError };
}

/**
 * Reads an ASL reply video back with IRIS 5. Called by the desk page until it settles:
 * it starts the job once the avatar video exists, then collects the result.
 */
export async function readBack(c: Ctx, desk: Desk, threadId: string, replyId: string): Promise<Thread> {
  const thread = await loadThread(c, desk, threadId);
  const r = thread.replies.find((x) => x.id === replyId);
  if (!r) throw new HttpError(404, "This reply does not exist.");
  if (!r.genId || r.readback?.state === "done" || r.readback?.state === "failed") return thread;

  if (r.readback?.state === "running") {
    const job = await c.api.getTranslation(r.readback.jobId);
    if (job.status === "queued" || job.status === "in_progress") return thread;
    await append(c, desk.deskId, { type: "readback.finished", at: c.now(), threadId, replyId, text: job.status === "completed" ? job.text : null, confidence: job.confidence });
    return loadThread(c, desk, threadId);
  }

  const video = await c.api.getGeneration(r.genId);
  if (video.status === "failed" || video.status === "canceled") {
    // No video will come. Say so, so neither page waits for one.
    await append(c, desk.deskId, { type: "reply.video_failed", at: c.now(), threadId, replyId });
    return loadThread(c, desk, threadId);
  }
  if (video.status !== "completed" || !video.output?.url) return thread;
  try {
    await charge(c, "translate", `readback-${replyId}`);
  } catch (e) {
    if (!(e instanceof LimitError) && !(e instanceof BudgetError)) throw e;
    // No allowance left for the check. The video is released unchecked and both sides are told.
    const at = c.now();
    await append(c, desk.deskId, { type: "readback.requested", at, threadId, replyId, jobId: "", model: READBACK_MODEL }, { type: "readback.finished", at: at + 1, threadId, replyId, text: null, confidence: null });
    return loadThread(c, desk, threadId);
  }
  const job = await c.api.createTranslation({ model: READBACK_MODEL, input: { url: video.output.url }, idempotencyKey: `readback-${replyId}` });
  await append(c, desk.deskId, { type: "readback.requested", at: c.now(), threadId, replyId, jobId: job.id, model: READBACK_MODEL });
  return loadThread(c, desk, threadId);
}

/**
 * Moves every unsettled read-back along. Both the desk page and the signer's page call
 * this while they poll, so the check finishes whichever side is watching.
 */
export async function advanceReplies(c: Ctx, desk: Desk, thread: Thread): Promise<Thread> {
  let current = thread;
  for (const r of thread.replies) {
    if (!r.genId || r.readback?.state === "done" || r.readback?.state === "failed") continue;
    try {
      current = await readBack(c, desk, thread.id, r.id);
    } catch (e) {
      if (!(e instanceof SignSpeakError)) throw e;
    }
  }
  return current;
}

/** Removes messages and their videos: one change to the document, however many messages. */
async function removeThreads(c: Ctx, desk: Desk, threads: Thread[]): Promise<void> {
  const ids = new Set(threads.map((t) => t.id));
  await change(c, desk.deskId, (doc) => (doc.events.some((e) => ids.has(e.threadId)) ? { ...doc, events: doc.events.filter((e) => !ids.has(e.threadId)) } : null));
  await c.store.remove(threads.filter((t) => !t.media.bundled).map((t) => t.media.path));
}

/** The signer throws away a recording they have not sent: the video and its translation are deleted. */
export async function discardThread(c: Ctx, desk: Desk, threadId: string): Promise<void> {
  const thread = await loadThread(c, desk, threadId);
  if (thread.sent) throw new HttpError(409, "This message was already sent. Ask the desk to delete it.");
  await removeThreads(c, desk, [thread]);
}

export async function deleteThread(c: Ctx, desk: Desk, threadId: string): Promise<void> {
  const thread = await loadThread(c, desk, threadId);
  if (threadId.startsWith("sample-")) {
    // Seeded samples are derived, not stored, so deletion is itself recorded.
    await append(c, desk.deskId, { type: "thread.deleted", at: c.now(), threadId });
    return;
  }
  await removeThreads(c, desk, [thread]);
}

/** Status of an avatar video, with a fresh short-lived link when it is ready. */
export async function generationStatus(c: Ctx, genId: string): Promise<{ status: string; url: string | null; seconds: number | null; error: string | null }> {
  try {
    const g = await c.api.getGeneration(genId);
    return { status: g.status, url: g.output?.url ?? null, seconds: g.output?.duration_sec ?? null, error: g.error?.message ?? null };
  } catch (e) {
    if (e instanceof SignSpeakError) return { status: "failed", url: null, seconds: null, error: e.message };
    throw e;
  }
}

/* ---------- what each side is allowed to see ---------- */

/** The signer sees their own message and the replies, never the desk's notes or sorting. */
export function signerView(thread: Thread, media: string) {
  return {
    id: thread.id,
    createdAt: thread.createdAt,
    stage: thread.stage,
    source: thread.source,
    sample: thread.sample ?? null,
    media,
    attempts: thread.attempts.map((a) => ({ model: a.model, outcome: a.outcome })),
    translation: thread.translation ? { text: thread.translation.text, model: thread.translation.model, confidence: thread.translation.confidence, sentences: thread.translation.sentences, recorded: thread.translation.recorded } : null,
    gate: thread.gate ?? null,
    details: thread.triage.details,
    needsLiveHelp: thread.triage.needsLiveHelp,
    sent: thread.sent ?? null,
    signback: thread.signback ?? null,
    replies: thread.replies.map(signerReply),
  };
}

/**
 * A reply as the signer sees it. The text is shown at once. The ASL video is held back
 * until IRIS 5 has read it back, and comes with the details that did not survive.
 */
function signerReply(r: Thread["replies"][number]) {
  const settled = r.readback?.state === "done" || r.readback?.state === "failed";
  const asl: "none" | "checking" | "ready" = !r.genId ? "none" : settled ? "ready" : "checking";
  return {
    id: r.id,
    at: r.at,
    text: r.text,
    readAt: r.readAt,
    asl,
    genId: asl === "ready" ? r.genId : null,
    /** Days, times and numbers in the text that the signed video may not show. */
    unclear: r.readback?.state === "done" ? (r.readback.missing ?? []) : [],
    checked: r.readback?.state === "done",
    /** An ASL video was asked for and could not be made. */
    videoFailed: Boolean(r.videoFailed),
  };
}
export type SignerThread = ReturnType<typeof signerView>;

export type DeskThread = Thread & { mediaUrl: string };
