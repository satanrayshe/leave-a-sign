import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDesk, updateDesk, getDesk } from "@/lib/desk";
import { BUDGET } from "@/lib/budget";
import { LIMITS, LimitError, spend, usageToday } from "@/lib/limits";
import { createReplay } from "@/lib/replay";
import * as svc from "@/lib/service";
import type { SignGeneration, SignSpeak, SignTranslation } from "@/lib/signspeak";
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
  await writeFile(path.join(dir, p), "fake video bytes");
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
const startLive = (c: svc.Ctx, desk: Awaited<ReturnType<typeof createDesk>>, sampleId: string) => svc.startThread(c, desk, { source: "sample", sampleId, live: true });

const GOOD = { status: "completed" as const, text: "I need to move my appointment to Friday at 3 PM.", confidence: 0.96, segments: [{ id: "seg_a", start: 0.4, end: 9.2, text: "I need to move my appointment to Friday at 3 PM." }] };

describe("the whole job, against the file store and a scripted API", () => {
  it("signer records, approves, desk corrects, replies in ASL, signer reads", async () => {
    const f = fakeApi([GOOD]);
    const c = context(f.api);
    const desk = await createDesk(c.store, tick());
    await updateDesk(c.store, desk.deskId, { vocabulary: "Dr. Okafor, physiotherapy" }, tick());
    const d = (await getDesk(c.store, desk.deskId))!;

    const { threadId, upload } = await svc.startThread(c, d, { source: "camera", mime: "video/webm;codecs=vp9", bytes: 5000 });
    expect(upload?.method).toBe("PUT");

    // Nothing is sent to Sign-Speak until the upload has landed.
    expect((await svc.advanceThread(c, d, threadId)).attempts).toEqual([]);
    expect(f.created).toHaveLength(0);

    await land(`desks/${d.deskId}/media/${threadId}.webm`);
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
    expect(await c.store.size(`desks/${d.deskId}/media/${threadId}.webm`)).toBeNull();
  });

  it("asks the signer to record again when nothing is recognized, without trying another model", async () => {
    const f = fakeApi([{ status: "completed", text: "", confidence: null, segments: [] }]);
    const c = context(f.api);
    const desk = await createDesk(c.store, tick());
    const { threadId } = await startLive(c, desk, "h01-dark");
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
    const { threadId } = await startLive(c, desk, "e10");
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
    const { threadId } = await startLive(c, desk, "e10");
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
    const { threadId } = await startLive(c, desk, "e10");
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
    await expect(svc.startThread(c, desk, { source: "upload", mime: "image/png", bytes: 10 })).rejects.toMatchObject({ status: 415 });
    await expect(svc.startThread(c, desk, { source: "upload", mime: "video/mp4", bytes: 0 })).rejects.toMatchObject({ status: 400 });
    await expect(svc.startThread(c, desk, { source: "upload", mime: "video/mp4", bytes: LIMITS.maxUploadBytes + 1 })).rejects.toMatchObject({ status: 413 });
    await expect(svc.startThread(c, desk, { source: "sample", sampleId: "nope" })).rejects.toMatchObject({ status: 400 });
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
    const { threadId } = await svc.startThread(c, desk, { source: "sample", sampleId: "v01" });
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
    const { threadId } = await startLive(c, desk, "e10");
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
    const { threadId } = await startLive(c, desk, "e10");
    await expect(svc.advanceThread(c, desk, threadId)).rejects.toMatchObject({ name: "BudgetError", scope: "day" });
    expect(f.created).toHaveLength(0);
  });

  it("refuses live work once the overall credit is spent", async () => {
    const f = spentApi(0.2, BUDGET.totalCredits);
    const c = context(f.api);
    const desk = await createDesk(c.store, tick());
    const { threadId } = await startLive(c, desk, "e10");
    await expect(svc.advanceThread(c, desk, threadId)).rejects.toMatchObject({ name: "BudgetError", scope: "total" });
  });

  it("still serves recorded samples when the credit is gone", async () => {
    const f = spentApi(99, 999);
    const c = context(f.api);
    const desk = await createDesk(c.store, tick());
    const { threadId } = await svc.startThread(c, desk, { source: "sample", sampleId: "e10" });
    await svc.advanceThread(c, desk, threadId);
    expect((await svc.advanceThread(c, desk, threadId)).translation?.text).toContain("1-888-674-6854");
  });

  it("allows live work under both caps", async () => {
    const f = spentApi(0.5, 20);
    const c = context(f.api);
    const desk = await createDesk(c.store, tick());
    const { threadId } = await startLive(c, desk, "e10");
    await svc.advanceThread(c, desk, threadId);
    expect(f.created).toHaveLength(1);
  });
});

describe("replay mode (no key)", () => {
  it("answers a bundled sample with the recorded IRIS 5 response", async () => {
    const c = context(createReplay());
    const desk = await createDesk(c.store, tick());
    const { threadId } = await svc.startThread(c, desk, { source: "sample", sampleId: "e10" });
    await svc.advanceThread(c, desk, threadId);
    const t = await svc.advanceThread(c, desk, threadId);
    expect(t.translation?.text).toContain("1-888-674-6854");
    expect(t.translation?.confidence).toBeGreaterThan(0.9);
    expect(t.triage.details.map((d) => d.kind)).toContain("phone");
  });

  it("says plainly that an upload needs a key", async () => {
    const c = context(createReplay());
    const desk = await createDesk(c.store, tick());
    const { threadId } = await svc.startThread(c, desk, { source: "upload", mime: "video/mp4", bytes: 100 });
    await land(`desks/${desk.deskId}/media/${threadId}.mp4`);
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
    const { threadId } = await startLive(c, desk, "e10");
    await expect(svc.advanceThread(c, desk, threadId)).rejects.toBeInstanceOf(LimitError);
    expect(f.created).toHaveLength(0);
  });
});
