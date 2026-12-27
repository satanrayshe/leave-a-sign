import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDesk, deskPath, getDeskDoc, updateDesk, getDesk, type DeskDoc } from "@/lib/desk";
import { steadyLink } from "@/lib/client";
import { delayAfter, nextCheck } from "@/lib/watch";
import { strongTag } from "@/lib/store/blob";
import { createMemoryStore } from "@/lib/store/memory";
import { withStandby } from "@/lib/store/standby";
import { mutate, StorageDown, type Doc, type Store } from "@/lib/store/types";
import { BUDGET, dailyAllowance } from "@/lib/budget";
import { LIMITS, LimitError, spend, usageToday } from "@/lib/limits";
import { createReplay } from "@/lib/replay";
import { SAMPLES } from "@/lib/samples";
import * as svc from "@/lib/service";
import { SignSpeakError, type SignGeneration, type SignSpeak, type SignTranslation } from "@/lib/signspeak";
import { createFsStore } from "@/lib/store/fs";

let dir = "";
let clock = 1_800_000_000_000;
const tick = () => (clock += 1000);

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "leave-a-sign-"));
  clock = 1_800_000_000_000;
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** Stands in for the browser's direct upload. */
async function land(p: string) {
  await mkdir(path.dirname(path.join(dir, p)), { recursive: true });
  // A WebM header that declares five seconds.
  const five = Buffer.alloc(8);
  five.writeDoubleBE(5000);
  await writeFile(path.join(dir, p), Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x80, 0x44, 0x89, 0x88]), five]));
}

function context(api: SignSpeak, visitor = "visitor1"): svc.Ctx {
  return { store: createFsStore(dir), api, visitor, origin: "http://localhost", now: tick };
}

const tx = (over: Partial<SignTranslation>): SignTranslation => ({ id: "slrtx_1", object: "sign.translation", model: "iris.5.glance", status: "completed", created_at: 1, started_at: 1, completed_at: 2, text: "", confidence: null, segments: [], usage: { input_seconds: 10 }, metadata: null, error: null, ...over });

/** A scripted stand-in for the Sign-Speak API: each created job gets the next scripted result. */
function fakeApi(script: Array<Partial<SignTranslation>>) {
  const created: Array<{ model: string; hint?: string; key?: string }> = [];
  const feedback: unknown[] = [];
  const generations: string[] = [];
  const jobs = new Map<string, SignTranslation>();
  const api: SignSpeak = {
    async createTranslation(a) {
      // As the real API does, the same idempotency key gives back the same job.
      const again = created.findIndex((x) => x.key && x.key === a.idempotencyKey);
      if (again >= 0) return tx({ id: `slrtx_${again + 1}`, model: a.model, status: "queued" });
      const id = `slrtx_${created.length + 1}`;
      created.push({ model: a.model, hint: a.hint, key: a.idempotencyKey });
      jobs.set(id, tx({ id, model: a.model, ...script[created.length - 1] }));
      return tx({ id, model: a.model, status: "queued" });
    },
    async getTranslation(id) {
      return jobs.get(id)!;
    },
    async cancelTranslation(id) {
      return jobs.get(id)!;
    },
    async createGeneration(a) {
      generations.push(a.text);
      return { id: `slggen_${generations.length}`, object: "sign.generation", model: a.model, status: "queued" } as SignGeneration;
    },
    async getGeneration(id) {
      return { id, object: "sign.generation", model: "slg.3.md", status: "completed", output: { url: "https://cdn.example/v.mp4", mime_type: "video/mp4", duration_sec: 4.2 } } as SignGeneration;
    },
    async sendFeedback(a) {
      feedback.push(a);
      return { id: "fb_1", object: "feedback", segment_id: a.segment_id, created_at: 1 };
    },
    async getUsage() {
      return { data: [], quota: { input_seconds: { limit_seconds: 36000, used_seconds: 0 }, period: "rolling_30d" } };
    },
  };
  return { api, created, feedback, generations };
}

/** A bundled sample sent to the (scripted) live API instead of its recorded response. */
const startLive = (c: svc.Ctx, desk: Awaited<ReturnType<typeof createDesk>>, sampleId: string) => svc.startThread(c, desk, { agreed: true, source: "sample", sampleId, live: true });

const GOOD = { status: "completed" as const, text: "I need to move my appointment to Friday at 3 PM.", confidence: 0.96, segments: [{ id: "seg_a", start: 0.4, end: 9.2, text: "I need to move my appointment to Friday at 3 PM." }] };

describe("the whole job, against the file store and a scripted API", () => {
  it("signer records, approves, desk corrects, replies in ASL, signer reads", async () => {
    const f = fakeApi([GOOD]);
    const c = context(f.api);
    const desk = await createDesk(c.store, tick());
    await updateDesk(c.store, desk.deskId, { vocabulary: "Dr. Okafor, physiotherapy" });
    const d = (await getDesk(c.store, desk.deskId))!;

    const { threadId, upload } = await svc.startThread(c, d, { agreed: true, source: "camera", mime: "video/webm;codecs=vp9", bytes: 5000 });
    expect(upload?.method).toBe("PUT");

    // Nothing is sent to Sign-Speak until the upload has landed.
    expect((await svc.advanceThread(c, d, threadId)).attempts).toEqual([]);
    expect(f.created).toHaveLength(0);

    await land(`media/${d.lineId}/${threadId}.webm`);
    let t = await svc.advanceThread(c, d, threadId);
    expect(t.stage).toBe("translating");
    expect(f.created).toEqual([{ model: "iris.5.gaze", hint: "Maple Street Clinic. Dr. Okafor, physiotherapy", key: `${threadId}-iris.5.gaze` }]);

    t = await svc.advanceThread(c, d, threadId);
    expect(t.stage).toBe("review");
    expect(t.gate?.verdict).toBe("clear");
    expect(t.translation?.text).toBe(GOOD.text);
    expect(t.triage).toMatchObject({ topic: "appointment", urgency: "routine" });
    expect(t.triage.details.map((x) => x.text)).toEqual(["Friday", "3 PM"]);

    // Polling again must not start a second, billable job.
    await svc.advanceThread(c, d, threadId);
    expect(f.created).toHaveLength(1);

    // The desk cannot see it until the signer sends it.
    expect((await svc.listThreads(c, d)).find((x) => x.id === threadId)?.sent).toBeUndefined();
    await expect(svc.reply(c, d, threadId, "OK", false)).rejects.toMatchObject({ status: 409 });

    t = await svc.sendThread(c, d, threadId, { text: GOOD.text, name: "Dana" });
    expect(t.stage).toBe("sent");
    expect(t.sent).toMatchObject({ edited: false });
    expect(t.from.name).toBe("Dana");

    // A desk correction is passed to Sign-Speak as feedback on that segment.
    t = await svc.correctSentence(c, d, threadId, 0, "I need to move my appointment to Friday at 2 PM.");
    expect(t.message).toContain("2 PM");
    expect(f.feedback).toEqual([{ segment_id: "seg_a", rating: "bad", correction: "I need to move my appointment to Friday at 2 PM." }]);

    const r = await svc.reply(c, d, threadId, "Your appointment is moved to Friday at 2 PM.", true);
    expect(r.aslError).toBeNull();
    expect(f.generations).toEqual(["Your appointment is moved to Friday at 2 PM."]);
    expect(r.thread.status).toBe("replied");
    expect(r.thread.replies[0]).toMatchObject({ text: "Your appointment is moved to Friday at 2 PM.", genId: "slggen_1" });

    await svc.markRead(c, d, threadId);
    t = await svc.loadThread(c, d, threadId);
    expect(t.replies[0].readAt).toBeTypeOf("number");
    expect(t.timeline.length).toBeGreaterThanOrEqual(6);
    expect(t.timeline.some((x) => /correct/i.test(x.label))).toBe(true);

    // The signer's view never carries the desk's notes or sorting.
    await svc.addNote(c, d, threadId, "Call the physio team first.");
    const view = svc.signerView(await svc.loadThread(c, d, threadId), "media-url");
    expect(JSON.stringify(view)).not.toContain("physio team");
    expect(view).not.toHaveProperty("triage");

    await svc.deleteThread(c, d, threadId);
    await expect(svc.loadThread(c, d, threadId)).rejects.toMatchObject({ status: 404 });
    expect(await c.store.size(`media/${d.lineId}/${threadId}.webm`)).toBeNull();
  });

  it("asks the signer to record again when nothing is recognized, without trying another model", async () => {
    const f = fakeApi([{ status: "completed", text: "", confidence: null, segments: [] }]);
    const c = context(f.api);
    const desk = await createDesk(c.store, tick());
    const { threadId } = await startLive(c, desk, "v03-dark");
    await svc.advanceThread(c, desk, threadId);
    const t = await svc.advanceThread(c, desk, threadId);
    expect(t.stage).toBe("review");
    expect(t.gate?.verdict).toBe("resign");
    expect(t.gate?.reasons[0].code).toBe("nothing_recognized");
    await svc.advanceThread(c, desk, threadId);
    expect(f.created.map((x) => x.model)).toEqual(["iris.5.gaze"]);
    // Nothing can be sent from an empty translation...
    await expect(svc.sendThread(c, desk, threadId, { text: "" })).rejects.toMatchObject({ status: 400 });
    // ...but the signer may type the message instead, and the desk sees it was typed.
    const sent = await svc.sendThread(c, desk, threadId, { text: "Please call my daughter." });
    expect(sent.sent?.edited).toBe(true);
  });

  it("retries a failed job once on another IRIS 5 tier and marks the result for checking", async () => {
    const f = fakeApi([{ status: "failed", error: { type: "api_error", code: "processing_failed", message: "boom" } }, GOOD]);
    const c = context(f.api);
    const desk = await createDesk(c.store, tick());
    const { threadId } = await startLive(c, desk, "v02");
    await svc.advanceThread(c, desk, threadId);
    let t = await svc.advanceThread(c, desk, threadId);
    expect(t.attempts.map((a) => [a.model, a.outcome])).toEqual([["iris.5.gaze", "failed"], ["iris.5.glance", "running"]]);
    t = await svc.advanceThread(c, desk, threadId);
    expect(t.translation?.model).toBe("iris.5.glance");
    expect(t.gate?.verdict).toBe("check");
    expect(t.gate?.reasons.map((r) => r.code)).toContain("second_opinion");
  });

  it("gives up after two failed jobs", async () => {
    const fail = { status: "failed" as const, error: { type: "api_error", code: "processing_failed", message: "boom" } };
    const f = fakeApi([fail, fail]);
    const c = context(f.api);
    const desk = await createDesk(c.store, tick());
    const { threadId } = await startLive(c, desk, "v02");
    for (let i = 0; i < 5; i++) await svc.advanceThread(c, desk, threadId);
    const t = await svc.loadThread(c, desk, threadId);
    expect(f.created).toHaveLength(2);
    expect(t.gate?.verdict).toBe("resign");
    expect(t.gate?.reasons[0].code).toBe("job_failed");
  });

  it("still sends the text reply when the ASL video cannot be made", async () => {
    const f = fakeApi([GOOD]);
    f.api.createGeneration = async () => {
      throw new Error("The ASL video could not be made.");
    };
    const c = context(f.api);
    const desk = await createDesk(c.store, tick());
    const { threadId } = await startLive(c, desk, "v02");
    await svc.advanceThread(c, desk, threadId);
    await svc.advanceThread(c, desk, threadId);
    await svc.sendThread(c, desk, threadId, { text: GOOD.text });
    const r = await svc.reply(c, desk, threadId, "We got your message.", true);
    expect(r.aslError).toBe("The ASL video could not be made.");
    expect(r.thread.replies[0]).toMatchObject({ text: "We got your message.", genId: null });
  });

  it("rejects the wrong file type, an empty file and an oversized file before any upload", async () => {
    const c = context(fakeApi([]).api);
    const desk = await createDesk(c.store, tick());
    await expect(svc.startThread(c, desk, { agreed: true, source: "upload", mime: "image/png", bytes: 10 })).rejects.toMatchObject({ status: 415 });
    await expect(svc.startThread(c, desk, { agreed: true, source: "upload", mime: "video/mp4", bytes: 0 })).rejects.toMatchObject({ status: 400 });
    await expect(svc.startThread(c, desk, { agreed: true, source: "upload", mime: "video/mp4", bytes: LIMITS.maxUploadBytes + 1 })).rejects.toMatchObject({ status: 413 });
    await expect(svc.startThread(c, desk, { agreed: true, source: "sample", sampleId: "nope" })).rejects.toMatchObject({ status: 400 });
  });

  it("refuses a video longer than the limit before any paid call", async () => {
    const f = fakeApi([GOOD]);
    const c = context(f.api);
    const desk = await createDesk(c.store, tick());
    const { threadId, upload } = await svc.startThread(c, desk, { agreed: true, source: "upload", mime: "video/webm", bytes: 4000 });
    expect(upload).not.toBeNull();
    // A WebM header that declares ten minutes.
    const ten = Buffer.alloc(8);
    ten.writeDoubleBE(600_000);
    const file = path.join(dir, `media/${desk.lineId}/${threadId}.webm`);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x80, 0x44, 0x89, 0x88]), ten]));
    const t = await svc.advanceThread(c, desk, threadId);
    expect(f.created).toHaveLength(0);
    expect(t.gate).toMatchObject({ verdict: "resign" });
    expect(t.gate?.reasons[0].message).toMatch(/600 seconds long/);
    // Polling again does not try another model.
    await svc.advanceThread(c, desk, threadId);
    expect(f.created).toHaveLength(0);
  });

  it("starts nothing until the signer has agreed to the Sign-Speak terms", async () => {
    const f = fakeApi([GOOD]);
    const c = context(f.api);
    const desk = await createDesk(c.store, tick());
    await expect(svc.startThread(c, desk, { source: "camera", mime: "video/webm", bytes: 16 })).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/agree/) });
    await expect(svc.startThread(c, desk, { source: "sample", sampleId: "v02", live: true })).rejects.toMatchObject({ status: 400 });
    expect((await svc.listThreads(c, desk)).filter((t) => !t.id.startsWith("sample-"))).toHaveLength(0);
  });

  it("sends nothing to Sign-Speak for a message that carries no agreement", async () => {
    const f = fakeApi([GOOD]);
    const c = context(f.api);
    const desk = await createDesk(c.store, tick());
    // A message stored before the agreement step existed.
    const at = tick();
    await mutate<DeskDoc>(c.store, deskPath(desk.deskId), (doc) => ({ ...doc!, events: [{ type: "thread.created", at, threadId: "oldthread000000aa", lineId: desk.lineId, from: { name: "", contact: "" }, source: "camera", media: { path: `media/${desk.lineId}/oldthread000000aa.webm`, mime: "video/webm", bytes: 16 } }] }));
    await land(`media/${desk.lineId}/oldthread000000aa.webm`);
    await expect(svc.advanceThread(c, desk, "oldthread000000aa")).rejects.toMatchObject({ status: 403 });
    expect(f.created).toHaveLength(0);
    expect(await usageToday(c.store, "translate", "visitor1", clock)).toEqual({ everyone: 0, visitor: 0 });
  });

  it("marks the details of the words the signer fixed, and gives the desk the contact they left", async () => {
    const f = fakeApi([{ status: "completed", text: "I need to move my appointment from Tuesday at 3 PM to Wednesday.", confidence: 0.95 }]);
    const c = context(f.api);
    const desk = await createDesk(c.store, tick());
    const { threadId } = await startLive(c, desk, "v01");
    await svc.advanceThread(c, desk, threadId);
    const before = await svc.advanceThread(c, desk, threadId);
    expect(before.triage.details.map((d) => d.text)).toContain("Wednesday");
    const t = await svc.sendThread(c, desk, threadId, { text: "I need to move my appointment from Tuesday at 3 PM to Friday.", name: "Dana", contact: "VP 208-555-0134" });
    const marked = t.triage.details.map((d) => d.text);
    expect(marked).toContain("Friday");
    expect(marked).not.toContain("Wednesday");
    expect(t.sent?.edited).toBe(true);
    expect(t.from).toEqual({ name: "Dana", contact: "VP 208-555-0134" });
  });

  it("refuses a video whose length cannot be read, before any paid call", async () => {
    const f = fakeApi([GOOD]);
    const c = context(f.api);
    const desk = await createDesk(c.store, tick());
    const { threadId } = await svc.startThread(c, desk, { agreed: true, source: "upload", mime: "video/mp4", bytes: 4000 });
    const file = path.join(dir, `media/${desk.lineId}/${threadId}.mp4`);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, "no header in here");
    const t = await svc.advanceThread(c, desk, threadId);
    await svc.advanceThread(c, desk, threadId);
    expect(f.created).toHaveLength(0);
    expect(t.gate?.reasons[0].message).toMatch(/could not read this video's length/);
    expect(await usageToday(c.store, "translate", "visitor1", clock)).toEqual({ everyone: 0, visitor: 0 });
  });

  it("keeps the desk's private id out of everything the signer's browser is given", async () => {
    const f = fakeApi([GOOD]);
    const c = context(f.api);
    const desk = await createDesk(c.store, tick());
    const { threadId, upload } = await svc.startThread(c, desk, { agreed: true, source: "camera", mime: "video/webm", bytes: 16 });
    await land(`media/${desk.lineId}/${threadId}.webm`);
    await svc.advanceThread(c, desk, threadId);
    const t = await svc.advanceThread(c, desk, threadId);
    const seen = JSON.stringify([upload, svc.signerView(t, await svc.mediaUrl(c, t))]);
    expect(seen).not.toContain(desk.deskId);
  });

  it("counts a translation once, however often the page asks while Sign-Speak is failing", async () => {
    const f = fakeApi([GOOD]);
    let calls = 0;
    f.api.createTranslation = async () => {
      calls++;
      throw new SignSpeakError(503, "unavailable", "Try later");
    };
    const c = context(f.api);
    const desk = await createDesk(c.store, tick());
    const { threadId } = await startLive(c, desk, "v02");
    for (let i = 0; i < 5; i++) await expect(svc.advanceThread(c, desk, threadId)).rejects.toBeInstanceOf(SignSpeakError);
    expect(calls).toBe(5);
    expect(await usageToday(c.store, "translate", "visitor1", clock)).toEqual({ everyone: 1, visitor: 1 });
  });

  it("stops asking when Sign-Speak refuses the request itself", async () => {
    const f = fakeApi([GOOD]);
    let calls = 0;
    f.api.createTranslation = async () => {
      calls++;
      throw new SignSpeakError(400, "invalid_media", "The file is not a video");
    };
    const c = context(f.api);
    const desk = await createDesk(c.store, tick());
    const { threadId } = await startLive(c, desk, "v02");
    for (let i = 0; i < 4; i++) await svc.advanceThread(c, desk, threadId);
    const t = await svc.loadThread(c, desk, threadId);
    expect(calls).toBe(1);
    expect(t.gate?.verdict).toBe("resign");
  });

  it("deletes a recording the signer discards, and one left unsent for a day", async () => {
    const f = fakeApi([GOOD, GOOD]);
    const c = context(f.api);
    const desk = await createDesk(c.store, tick());
    const media = (id: string) => `media/${desk.lineId}/${id}.webm`;
    const one = await svc.startThread(c, desk, { agreed: true, source: "camera", mime: "video/webm", bytes: 16 });
    await land(media(one.threadId));
    await svc.discardThread(c, desk, one.threadId);
    expect(await c.store.size(media(one.threadId))).toBeNull();
    await expect(svc.loadThread(c, desk, one.threadId)).rejects.toThrow(/does not exist/);

    const two = await svc.startThread(c, desk, { agreed: true, source: "camera", mime: "video/webm", bytes: 16 });
    await land(media(two.threadId));
    expect((await svc.listThreads(c, desk)).some((t) => t.id === two.threadId)).toBe(true);
    clock += svc.UNSENT_KEPT_MS + 1000;
    expect((await svc.listThreads(c, desk)).some((t) => t.id === two.threadId)).toBe(false);
    expect(await c.store.size(media(two.threadId))).toBeNull();
  });

  it("does not let the signer's page delete a message that was sent", async () => {
    const c = context(fakeApi([GOOD]).api);
    const desk = await createDesk(c.store, tick());
    const { threadId } = await startLive(c, desk, "v02");
    await svc.advanceThread(c, desk, threadId);
    await svc.advanceThread(c, desk, threadId);
    await svc.sendThread(c, desk, threadId, { text: GOOD.text });
    await expect(svc.discardThread(c, desk, threadId)).rejects.toThrow(/already sent/);
  });

  it("gives a new desk sample messages and lets staff remove one", async () => {
    const c = context(createReplay());
    const desk = await createDesk(c.store, tick());
    const threads = await svc.listThreads(c, desk);
    expect(threads.length).toBeGreaterThanOrEqual(4);
    expect(threads.every((t) => t.sent && t.source === "sample")).toBe(true);
    expect(threads.some((t) => t.gate?.verdict === "check")).toBe(true);
    await svc.deleteThread(c, desk, threads[0].id);
    expect((await svc.listThreads(c, desk)).map((t) => t.id)).not.toContain(threads[0].id);
  });
});

describe("bundled samples", () => {
  it("answer with the recorded IRIS 5 response and never call the paid API", async () => {
    const f = fakeApi([GOOD]);
    const c = context(f.api);
    const desk = await createDesk(c.store, tick());
    const { threadId } = await svc.startThread(c, desk, { agreed: true, source: "sample", sampleId: "v01" });
    await svc.advanceThread(c, desk, threadId);
    const t = await svc.advanceThread(c, desk, threadId);
    expect(f.created).toHaveLength(0);
    expect(t.translation?.recorded).toBe(true);
    expect(t.translation?.model).toBe("iris.5.gaze");
    // The avatar was asked to sign "Friday". IRIS 5 read "Wednesday", with high confidence.
    expect(t.sample?.script).toContain("Friday");
    expect(t.translation?.text).toContain("Wednesday");
    expect(t.gate?.verdict).toBe("clear");
    // So the gate alone would let it through. The day is one of the details both sides are asked to check.
    expect(t.triage.details.map((d) => d.text)).toContain("Wednesday");
    expect(await usageToday(c.store, "translate", "visitor1", clock)).toEqual({ everyone: 0, visitor: 0 });
  });
});

describe("read-back of an ASL reply", () => {
  async function replied(script: Array<Partial<SignTranslation>>, replyText: string) {
    const f = fakeApi(script);
    const c = context(f.api);
    const desk = await createDesk(c.store, tick());
    const { threadId } = await startLive(c, desk, "v02");
    await svc.advanceThread(c, desk, threadId);
    await svc.advanceThread(c, desk, threadId);
    await svc.sendThread(c, desk, threadId, { text: GOOD.text });
    const r = await svc.reply(c, desk, threadId, replyText, true);
    return { f, c, desk, threadId, replyId: r.thread.replies[0].id };
  }

  it("flags a day and a phone number that did not survive the signing", async () => {
    const s = await replied([GOOD, { status: "completed", text: "Yes, live chat is open Monday from 10 a.m. to 4 p.m. The hotline number is 1-866-684-6884.", confidence: 0.98 }], "Yes. Live chat is open Monday to Friday from 10 AM to 4 PM. The hotline number is 1-888-674-6854.");
    let t = await svc.readBack(s.c, s.desk, s.threadId, s.replyId);
    expect(t.replies[0].readback).toMatchObject({ state: "running", model: "iris.5.glance" });
    t = await svc.readBack(s.c, s.desk, s.threadId, s.replyId);
    expect(t.replies[0].readback).toMatchObject({ state: "done", missing: ["Friday", "1-888-674-6854"] });
    // Asking again does not start, or pay for, another job.
    await svc.readBack(s.c, s.desk, s.threadId, s.replyId);
    expect(s.f.created).toHaveLength(2);
  });

  it("passes a reply whose details come back the same, whatever the formatting", async () => {
    const s = await replied([GOOD, { status: "completed", text: "Your appointment has been moved to Friday at 2:00 p.m.", confidence: 0.97 }], "Your appointment is moved to Friday at 2 PM.");
    await svc.readBack(s.c, s.desk, s.threadId, s.replyId);
    const t = await svc.readBack(s.c, s.desk, s.threadId, s.replyId);
    expect(t.replies[0].readback).toMatchObject({ state: "done", missing: [] });
  });

  it("holds the ASL video back from the signer until it has been read back, then names what is unclear", async () => {
    const s = await replied([GOOD, { status: "completed", text: "Your appointment has been moved to Monday at 2 PM.", confidence: 0.99 }], "Your appointment is moved to Friday at 2 PM.");
    const seen = async () => svc.signerView(await svc.advanceReplies(s.c, s.desk, await svc.loadThread(s.c, s.desk, s.threadId)), "").replies[0];
    // The text is there at once. The video is not.
    expect(svc.signerView(await svc.loadThread(s.c, s.desk, s.threadId), "").replies[0]).toMatchObject({ text: "Your appointment is moved to Friday at 2 PM.", asl: "checking", genId: null });
    // The signer's own polling moves the check along, with no desk open.
    expect(await seen()).toMatchObject({ asl: "checking", genId: null });
    expect(await seen()).toMatchObject({ asl: "ready", genId: "slggen_1", unclear: ["Friday"], checked: true });
  });

  it("releases the video unchecked, and says so, when the allowance for the check is used up", async () => {
    const s = await replied([GOOD], "See you on Friday at 2 PM.");
    for (let i = 0; i < LIMITS.perVisitorPerDay.translate; i++) await spend(s.c.store, "translate", "visitor1", tick()).catch(() => {});
    const t = await svc.advanceReplies(s.c, s.desk, await svc.loadThread(s.c, s.desk, s.threadId));
    expect(t.replies[0].readback?.state).toBe("failed");
    expect(svc.signerView(t, "").replies[0]).toMatchObject({ asl: "ready", checked: false, unclear: [] });
    expect(s.f.created).toHaveLength(1);
  });

  it("tells both sides when the avatar video cannot be made, and stops waiting for it", async () => {
    const s = await replied([GOOD], "See you on Friday at 2 PM.");
    s.f.api.getGeneration = async (id) => ({ id, object: "sign.generation", model: "slg.3.md", status: "failed" }) as SignGeneration;
    const t = await svc.advanceReplies(s.c, s.desk, await svc.loadThread(s.c, s.desk, s.threadId));
    expect(t.replies[0]).toMatchObject({ genId: null, videoFailed: true });
    expect(svc.signerView(t, "").replies[0]).toMatchObject({ asl: "none", videoFailed: true, text: "See you on Friday at 2 PM." });
    expect(s.f.created).toHaveLength(1);
  });

  it("counts one read-back once when the desk and the signer both ask for it", async () => {
    const s = await replied([GOOD, { status: "completed", text: "See you on Friday at 2 PM.", confidence: 0.9 }], "See you on Friday at 2 PM.");
    const before = await usageToday(s.c.store, "translate", "visitor1", clock);
    await Promise.all([svc.readBack(s.c, s.desk, s.threadId, s.replyId), svc.readBack(s.c, s.desk, s.threadId, s.replyId)]);
    const after = await usageToday(s.c.store, "translate", "visitor1", clock);
    expect(after.visitor - before.visitor).toBe(1);
  });

  it("says so when the avatar video cannot be read back", async () => {
    const s = await replied([GOOD, { status: "completed", text: "", confidence: null }], "See you on Friday.");
    await svc.readBack(s.c, s.desk, s.threadId, s.replyId);
    const t = await svc.readBack(s.c, s.desk, s.threadId, s.replyId);
    expect(t.replies[0].readback?.state).toBe("failed");
  });
});

describe("spending cap", () => {
  const spentApi = (today: number, total: number) => {
    const f = fakeApi([GOOD]);
    f.api.getUsage = async () => ({
      data: [
        { start_time: Math.floor(clock / 86_400_000) * 86400 - 86400, credits: total - today },
        { start_time: Math.floor(clock / 86_400_000) * 86400, credits: today },
      ],
      quota: { input_seconds: { limit_seconds: 36000, used_seconds: 0 }, period: "rolling_30d" },
    });
    return f;
  };

  it("refuses live work once today's credits are spent, before calling the paid API", async () => {
    const f = spentApi(BUDGET.dailyCredits, 20);
    const c = context(f.api);
    const desk = await createDesk(c.store, tick());
    const { threadId } = await startLive(c, desk, "v02");
    await expect(svc.advanceThread(c, desk, threadId)).rejects.toMatchObject({ name: "BudgetError", scope: "day" });
    expect(f.created).toHaveLength(0);
  });

  it("shares the credit that is left over the days until the demo ends", () => {
    const day = 86_400_000;
    // 30 credits left, 10 days to go: 3 a day, below the 4-a-day cap.
    expect(dailyAllowance({ total: BUDGET.totalCredits - 30, today: 0 }, BUDGET.until - 10 * day)).toBeCloseTo(3, 5);
    // Today's own spending does not shrink today's allowance.
    expect(dailyAllowance({ total: BUDGET.totalCredits - 28, today: 2 }, BUDGET.until - 10 * day)).toBeCloseTo(3, 5);
    // Plenty left: the cap applies.
    expect(dailyAllowance({ total: 0, today: 0 }, BUDGET.until - 2 * day)).toBe(BUDGET.dailyCredits);
    // Nothing left: nothing allowed.
    expect(dailyAllowance({ total: BUDGET.totalCredits, today: 0 }, BUDGET.until - 2 * day)).toBe(0);
  });

  it("refuses live work once the overall credit is spent", async () => {
    const f = spentApi(0.2, BUDGET.totalCredits);
    const c = context(f.api);
    const desk = await createDesk(c.store, tick());
    const { threadId } = await startLive(c, desk, "v02");
    await expect(svc.advanceThread(c, desk, threadId)).rejects.toMatchObject({ name: "BudgetError", scope: "total" });
  });

  it("still serves recorded samples when the credit is gone", async () => {
    const f = spentApi(99, 999);
    const c = context(f.api);
    const desk = await createDesk(c.store, tick());
    const { threadId } = await svc.startThread(c, desk, { agreed: true, source: "sample", sampleId: "v02" });
    await svc.advanceThread(c, desk, threadId);
    expect((await svc.advanceThread(c, desk, threadId)).translation?.text).toContain("$240");
  });

  it("allows live work under both caps", async () => {
    const f = spentApi(0.5, 20);
    const c = context(f.api);
    const desk = await createDesk(c.store, tick());
    const { threadId } = await startLive(c, desk, "v02");
    await svc.advanceThread(c, desk, threadId);
    expect(f.created).toHaveLength(1);
  });
});

describe("replay mode (no key)", () => {
  it("answers a bundled sample with the recorded IRIS 5 response", async () => {
    const c = context(createReplay());
    const desk = await createDesk(c.store, tick());
    const { threadId } = await svc.startThread(c, desk, { agreed: true, source: "sample", sampleId: "v02" });
    await svc.advanceThread(c, desk, threadId);
    const t = await svc.advanceThread(c, desk, threadId);
    expect(t.translation?.text).toContain("$240");
    expect(t.translation?.confidence).toBeGreaterThan(0.9);
    expect(t.triage.details.map((d) => d.kind)).toContain("money");
  });

  it("holds the cropped avatar sample for a check: IRIS 5 wrote something else, and was unsure", async () => {
    const c = context(createReplay());
    const desk = await createDesk(c.store, tick());
    const { threadId } = await svc.startThread(c, desk, { agreed: true, source: "sample", sampleId: "v05-hands-cut" });
    await svc.advanceThread(c, desk, threadId);
    const t = await svc.advanceThread(c, desk, threadId);
    expect(t.translation?.text).toBe("I'll see you tomorrow at NTID.");
    expect(t.gate?.verdict).toBe("check");
    expect(t.sample?.script).toContain("Oak Street");
  });

  it("sends nothing for the darkened avatar sample and asks the signer to record again", async () => {
    const c = context(createReplay());
    const desk = await createDesk(c.store, tick());
    const { threadId } = await svc.startThread(c, desk, { agreed: true, source: "sample", sampleId: "v03-dark" });
    await svc.advanceThread(c, desk, threadId);
    const t = await svc.advanceThread(c, desk, threadId);
    expect(t.gate?.verdict).toBe("resign");
    expect(t.gate?.reasons[0].code).toBe("nothing_recognized");
  });

  it("has a clip in the site for every sample, and every sample is signed by the avatar", () => {
    for (const s of SAMPLES) {
      expect(existsSync(path.join(import.meta.dirname, "..", "public", "samples", `${s.id}.mp4`)), s.id).toBe(true);
      expect(s.signer, s.id).toBe("avatar");
      expect(s.script, s.id).toBeTruthy();
    }
  });

  it("puts a message that is held for a check in a new desk's inbox", async () => {
    const c = context(createReplay());
    const desk = await createDesk(c.store, tick());
    const inbox = await svc.listThreads(c, desk);
    expect(inbox.some((t) => t.gate?.verdict === "check")).toBe(true);
  });

  it("says plainly that an upload needs a key", async () => {
    const c = context(createReplay());
    const desk = await createDesk(c.store, tick());
    const { threadId } = await svc.startThread(c, desk, { agreed: true, source: "upload", mime: "video/mp4", bytes: 100 });
    await land(`media/${desk.lineId}/${threadId}.mp4`);
    for (let i = 0; i < 4; i++) await svc.advanceThread(c, desk, threadId);
    const t = await svc.loadThread(c, desk, threadId);
    expect(t.gate?.verdict).toBe("resign");
    expect(t.gate?.reasons[0].message).toContain("SIGN_SPEAK_API_KEY");
  });
});

describe("daily allowance", () => {
  it("stops one visitor without stopping the others", async () => {
    const store = createFsStore(dir);
    for (let i = 0; i < LIMITS.perVisitorPerDay.translate; i++) await spend(store, "translate", "aaaa", clock);
    await expect(spend(store, "translate", "aaaa", clock)).rejects.toBeInstanceOf(LimitError);
    await expect(spend(store, "translate", "bbbb", clock)).resolves.toBeUndefined();
    expect(await usageToday(store, "translate", "aaaa", clock)).toEqual({ everyone: LIMITS.perVisitorPerDay.translate + 1, visitor: LIMITS.perVisitorPerDay.translate });
  });

  it("resets the next day", async () => {
    const store = createFsStore(dir);
    for (let i = 0; i < LIMITS.perVisitorPerDay.generate; i++) await spend(store, "generate", "aaaa", clock);
    await expect(spend(store, "generate", "aaaa", clock + 86_400_000)).resolves.toBeUndefined();
  });

  it("a translation request over the allowance never reaches Sign-Speak", async () => {
    const f = fakeApi([GOOD]);
    const c = context(f.api, "cccc");
    const desk = await createDesk(c.store, tick());
    for (let i = 0; i < LIMITS.perVisitorPerDay.translate; i++) await spend(c.store, "translate", "cccc", clock);
    const { threadId } = await startLive(c, desk, "v02");
    await expect(svc.advanceThread(c, desk, threadId)).rejects.toBeInstanceOf(LimitError);
    expect(f.created).toHaveLength(0);
  });
});

/**
 * Counts what a store would be charged for on Vercel Blob's free plan: a write or an
 * upload is an "advanced" operation (2,000 a month), a read that is not answered from the
 * copy in memory is a "simple" one (10,000 a month). Time is moved by hand, as a page polling would.
 */
function counting(inner: Store) {
  const ops = { reads: 0, writes: 0, media: 0 };
  let t = 0;
  const seen = new Map<string, number>();
  const store: Store = {
    ...inner,
    async read<T>(p: string, maxAgeMs = 0) {
      if (!seen.has(p) || t - seen.get(p)! > maxAgeMs) {
        ops.reads++;
        seen.set(p, t);
      }
      return inner.read<T>(p);
    },
    async write(p, value, tag) {
      ops.writes++;
      seen.set(p, t);
      return inner.write(p, value, tag);
    },
    async size(p) {
      ops.media++;
      return inner.size(p);
    },
    async readBytes(p) {
      ops.media++;
      return inner.readBytes(p);
    },
  };
  return { store, ops, wait: (ms: number) => (t += ms), take: () => { const was = { ...ops }; ops.reads = ops.writes = ops.media = 0; return was; } };
}

describe("what the store is asked to do", () => {
  it("stays within a known number of operations for a visitor's whole journey", async () => {
    const f = fakeApi([GOOD, { status: "completed", text: "Your appointment is moved to Friday at 3 PM.", confidence: 0.95 }]);
    const k = counting(createFsStore(dir));
    const get = (): svc.Ctx => ({ store: k.store, api: f.api, visitor: "visitor1", origin: "http://localhost", now: tick, maxAgeMs: 5000 });
    const post = (): svc.Ctx => ({ ...get(), maxAgeMs: 1000 });

    // A visitor opens a desk and its page loads.
    const desk = await createDesk(k.store, tick());
    await svc.listThreads(get(), await svc.requireDesk(get(), desk.deskId));
    // The customer opens the link, records, and the page polls every 2.5 s while IRIS 5 works (12 polls here).
    await svc.requireLine(get(), desk.lineId);
    const { threadId } = await svc.startThread(post(), desk, { agreed: true, source: "camera", mime: "video/webm", bytes: 16 });
    await land(`media/${desk.lineId}/${threadId}.webm`);
    for (let i = 0; i < 12; i++) {
      k.wait(2500);
      await svc.advanceThread(get(), await svc.requireLine(get(), desk.lineId), threadId);
    }
    // They send it. The desk page asks again, staff reply with ASL, both pages poll every 4 s until the read-back is in (10 polls each).
    k.wait(8000);
    await svc.sendThread(post(), await svc.requireLine(post(), desk.lineId), threadId, { text: GOOD.text });
    k.wait(6000);
    await svc.listThreads(get(), await svc.requireDesk(get(), desk.deskId));
    k.wait(20_000);
    const r = await svc.reply(post(), await svc.requireDesk(post(), desk.deskId), threadId, "Your appointment is moved to Friday at 3 PM.", true);
    for (let i = 0; i < 10; i++) {
      k.wait(4000);
      const d = await svc.requireLine(get(), desk.lineId);
      await svc.advanceReplies(get(), d, await svc.advanceThread(get(), d, threadId));
      await svc.readBack(post(), await svc.requireDesk(post(), desk.deskId), threadId, r.thread.replies[0].id);
    }
    await svc.markRead(post(), await svc.requireLine(post(), desk.lineId), threadId);
    const done = await svc.loadThread(get(), desk, threadId);
    expect(done.replies[0].readback?.state).toBe("done");
    expect(done.replies[0].readAt).toBeDefined();

    const used = k.take();
    // Advanced: 2 to open the desk, then one per change (start, request, result, send, reply, read-back asked, read-back in, read) and 3 for the allowance ledger. The browser's upload adds 1.
    expect(used.writes).toBeLessThanOrEqual(13);
    // Simple: reads not answered from memory, plus the size and length check of the upload.
    expect(used.reads + used.media).toBeLessThanOrEqual(40);

    // Afterwards both pages sit open. A poll inside five seconds of the last one costs nothing; one after costs a single read.
    k.wait(6000);
    await svc.advanceThread(get(), await svc.requireLine(get(), desk.lineId), threadId);
    expect(k.take()).toMatchObject({ reads: 1, writes: 0 });
  });

  it("keeps both changes when two requests write to the same desk at once", async () => {
    const f = fakeApi([GOOD]);
    for (const store of [createFsStore(dir), createMemoryStore()]) {
      const c: svc.Ctx = { store, api: f.api, visitor: "visitor1", origin: "http://localhost", now: tick };
      const desk = await createDesk(store, tick());
      const made = await Promise.all(Array.from({ length: 12 }, () => svc.startThread(c, desk, { agreed: true, source: "sample", sampleId: "v01" })));
      const all = await svc.listThreads(c, desk);
      for (const m of made) expect(all.some((t) => t.id === m.threadId)).toBe(true);
    }
  });

  it("records a finished job once when two requests see it finish together", async () => {
    const f = fakeApi([GOOD]);
    const c = context(f.api);
    const desk = await createDesk(c.store, tick());
    const { threadId } = await svc.startThread(c, desk, { agreed: true, source: "camera", mime: "video/webm", bytes: 16 });
    await land(`media/${desk.lineId}/${threadId}.webm`);
    await Promise.all([svc.advanceThread(c, desk, threadId), svc.advanceThread(c, desk, threadId)]);
    await Promise.all([svc.advanceThread(c, desk, threadId), svc.advanceThread(c, desk, threadId), svc.advanceThread(c, desk, threadId)]);
    const events = (await getDeskDoc(c.store, desk.deskId))!.events.filter((e) => e.threadId === threadId);
    expect(events.filter((e) => e.type === "translation.requested")).toHaveLength(1);
    expect(events.filter((e) => e.type === "translation.completed")).toHaveLength(1);
    expect(f.created).toHaveLength(1);
  });

  it("uses the version tag the store accepts, also for a document that was sent compressed", () => {
    expect(strongTag('W/"74d403ab81830dbe8e0512edd15cb4e3"')).toBe('"74d403ab81830dbe8e0512edd15cb4e3"');
    expect(strongTag('"74d403ab81830dbe8e0512edd15cb4e3"')).toBe('"74d403ab81830dbe8e0512edd15cb4e3"');
  });

  it("has no way to list the store", async () => {
    for (const f of ["blob.ts", "fs.ts", "memory.ts", "types.ts"]) expect(await readFile(path.join(process.cwd(), "lib/store", f), "utf8")).not.toMatch(/\blist\(/);
  });
});

describe("when storage refuses requests", () => {
  const refusing = (): Store => {
    const no = async (): Promise<never> => {
      throw new StorageDown();
    };
    return { kind: "blob", read: no, write: no, remove: no, uploadTarget: no, readUrl: no, readBytes: no, size: no };
  };

  it("still opens a temporary desk and plays the sample messages from the bundled recordings", async () => {
    const store = withStandby(refusing());
    const c: svc.Ctx = { store, api: createReplay(), visitor: "v", origin: "http://localhost", now: tick };
    const desk = await createDesk(store, tick());
    expect(store.degraded?.()).toBe(true);
    const inbox = await svc.listThreads(c, await svc.requireDesk(c, desk.deskId));
    expect(inbox.filter((t) => t.id.startsWith("sample-")).length).toBeGreaterThan(3);
    const { threadId } = await svc.startThread(c, await svc.requireLine(c, desk.lineId), { agreed: true, source: "sample", sampleId: "v01" });
    await svc.advanceThread(c, desk, threadId);
    const t = await svc.advanceThread(c, desk, threadId);
    expect(t.translation?.text).toContain("Wednesday");
    const sent = await svc.sendThread(c, desk, threadId, { text: t.translation!.text });
    expect(await svc.mediaUrl(c, sent)).toBe("/samples/v01.mp4");
    expect((await svc.reply(c, desk, threadId, "See you then.", false)).thread.replies).toHaveLength(1);
  });

  it("says plainly that recordings cannot be saved and that saved desks cannot be opened", async () => {
    const store = withStandby(refusing());
    const c: svc.Ctx = { store, api: createReplay(), visitor: "v", origin: "http://localhost", now: tick };
    const desk = await createDesk(store, tick());
    await expect(svc.startThread(c, desk, { agreed: true, source: "camera", mime: "video/webm", bytes: 16 })).rejects.toBeInstanceOf(StorageDown);
    await expect(svc.requireDesk(c, "adeskfrombefore00000")).rejects.toMatchObject({ status: 503, message: expect.stringMatching(/storage is not available/) });
    await expect(svc.requireLine(c, "oldline1")).rejects.toMatchObject({ status: 503, message: expect.stringMatching(/sample messages still work/) });
  });

  it("goes back to the real store once it answers again", async () => {
    let down = true;
    let now = 1000;
    const real = createMemoryStore();
    const flaky: Store = { ...real, read: async (p, a) => (down ? Promise.reject(new StorageDown()) : real.read(p, a)), write: async (p, v, t) => (down ? Promise.reject(new StorageDown()) : real.write(p, v, t)) };
    const store = withStandby(flaky, () => now);
    await store.write("a.json", 1, null);
    expect(store.degraded?.()).toBe(true);
    down = false;
    now += 11 * 60_000;
    await store.write("b.json", 2, null);
    expect(store.degraded?.()).toBe(false);
    expect((await real.read("b.json"))?.value).toBe(2);
  });
});

describe("a page is never shown a step back", () => {
  /** A second server: its memory holds whatever it last read, however old, until asked for something newer. */
  function lagging(inner: Store): Store {
    const kept = new Map<string, unknown>();
    return {
      ...inner,
      async read<T>(p: string, maxAgeMs = 0) {
        if (maxAgeMs > 0 && kept.has(p)) return kept.get(p) as Doc<T> | null;
        const doc = await inner.read<T>(p);
        kept.set(p, doc);
        return doc;
      },
    };
  }

  it("finds a message made a moment ago through another server", async () => {
    const f = fakeApi([GOOD]);
    const real = createFsStore(dir);
    const a: svc.Ctx = { store: real, api: f.api, visitor: "v", origin: "http://localhost", now: tick };
    const b = (minRev = 0): svc.Ctx => ({ store: other, api: f.api, visitor: "v", origin: "http://localhost", now: tick, maxAgeMs: 5000, minRev });
    const other = lagging(real);
    const desk = await createDesk(real, tick());
    await svc.listThreads(b(), await svc.requireDesk(b(), desk.deskId)); // the desk page has warmed the other server's copy
    const { threadId } = await svc.startThread(a, desk, { agreed: true, source: "sample", sampleId: "v01" });
    expect((await svc.loadThread(b(), desk, threadId)).id).toBe(threadId);
  });

  it("does not show a sent message as unsent from an older copy", async () => {
    const f = fakeApi([GOOD]);
    const real = createFsStore(dir);
    const other = lagging(real);
    const a: svc.Ctx = { store: real, api: f.api, visitor: "v", origin: "http://localhost", now: tick };
    const b = (minRev = 0): svc.Ctx => ({ store: other, api: f.api, visitor: "v", origin: "http://localhost", now: tick, maxAgeMs: 5000, minRev });
    const desk = await createDesk(real, tick());
    const { threadId } = await svc.startThread(a, desk, { agreed: true, source: "sample", sampleId: "v01" });
    await svc.advanceThread(a, desk, threadId);
    const t = await svc.advanceThread(a, desk, threadId);
    expect((await svc.loadThread(b(), desk, threadId)).sent).toBeUndefined(); // the other server now holds the unsent state
    const sender: svc.Ctx = { ...a };
    await svc.sendThread(sender, desk, threadId, { text: t.translation!.text });
    const stored = (await getDeskDoc(real, desk.deskId))!;
    expect(sender.rev).toBe(stored.rev);
    expect(stored.rev).toBe(stored.events.length);
    // Without the revision the old copy would answer. With it, the store is read again.
    expect((await svc.loadThread(b(), desk, threadId)).sent).toBeUndefined();
    expect((await svc.loadThread(b(sender.rev), desk, threadId)).sent).toBeDefined();
  });

  it("clears several recordings that were never sent with one change", async () => {
    const f = fakeApi([]);
    const k = counting(createFsStore(dir));
    const c: svc.Ctx = { store: k.store, api: f.api, visitor: "v", origin: "http://localhost", now: tick };
    const desk = await createDesk(k.store, tick());
    const ids: string[] = [];
    for (let i = 0; i < 6; i++) {
      const { threadId } = await svc.startThread(c, desk, { agreed: true, source: "camera", mime: "video/webm", bytes: 16 });
      await land(`media/${desk.lineId}/${threadId}.webm`);
      ids.push(threadId);
    }
    clock += svc.UNSENT_KEPT_MS + 60_000;
    k.take();
    const left = await svc.listThreads(c, desk);
    expect(left.some((t) => ids.includes(t.id))).toBe(false);
    expect(k.take().writes).toBe(1);
  });
});

describe("how often an open page asks again", () => {
  it("does not remember a missing video link in place of a real one", () => {
    expect(steadyLink("t2", "", 0)).toBe("");
    expect(steadyLink("t2", "https://store/v?sig=a", 6000)).toBe("https://store/v?sig=a");
    expect(steadyLink("t2", "", 12_000)).toBe("https://store/v?sig=a");
  });

  it("keeps the video link in use, so asking for news does not load the video again", () => {
    expect(steadyLink("t1", "https://store/v?sig=a", 0)).toBe("https://store/v?sig=a");
    expect(steadyLink("t1", "https://store/v?sig=b", 60_000)).toBe("https://store/v?sig=a");
    expect(steadyLink("t1", "https://store/v?sig=c", 21 * 60_000)).toBe("https://store/v?sig=c");
  });

  it("asks every 6 seconds for a minute, then slower, and stops after ten minutes", () => {
    let idle = 0;
    const asked: number[] = [];
    for (let ms = nextCheck(idle); ms !== null; ms = nextCheck(idle)) {
      asked.push(ms);
      idle += ms;
    }
    expect(asked.length).toBe(27);
    expect(Math.max(...asked.slice(0, 18))).toBeLessThanOrEqual(15_000);
    expect(idle).toBe(10 * 60_000);
  });

  it("asks about a running job quickly, but not for ever", () => {
    expect(delayAfter(2500, 20_000)).toBe(2500);
    expect(delayAfter(2500, 4 * 60_000)).toBe(30_000);
    expect(delayAfter(4000, 11 * 60_000)).toBeNull();
    expect(delayAfter(null, 0)).toBeNull();
  });
});
