import { describe, expect, it } from "vitest";
import { coverageOf, gate, GATE } from "@/lib/pipeline/gate";
import { nextModel } from "@/lib/pipeline/ladder";
import { checkPlainLanguage } from "@/lib/pipeline/plain";
import { endsMidSentence, sentencesToText, toSentences } from "@/lib/pipeline/postprocess";
import { missingDetails } from "@/lib/pipeline/readback";
import { findDetails, triage } from "@/lib/pipeline/triage";

const seg = (id: string, start: number, end: number, text: string) => ({ id, start, end, text });

describe("toSentences", () => {
  it("joins the 'E.' / 'coli ...' split that IRIS 5 produces", () => {
    const out = toSentences([seg("a", 0.3, 0.8, "E."), seg("b", 0.97, 16, "coli O157:H7 is a dangerous bacterial infection.")]);
    expect(out).toHaveLength(1);
    expect(out[0].text).toBe("E. coli O157:H7 is a dangerous bacterial infection.");
    expect(out[0].ids).toEqual(["a", "b"]);
    expect(out[0].start).toBe(0.3);
    expect(out[0].end).toBe(16);
  });

  it("attaches a trailing lowercase fragment to the sentence before it", () => {
    const out = toSentences([seg("a", 0.6, 3.4, "There are over 100 different types of E."), seg("b", 3.5, 4, "coli."), seg("c", 4.2, 7.1, "Some are extremely dangerous, but most are minor.")]);
    expect(out.map((s) => s.text)).toEqual(["There are over 100 different types of E. coli.", "Some are extremely dangerous, but most are minor."]);
  });

  it("keeps ordinary sentences apart and skips empty segments", () => {
    const out = toSentences([seg("a", 0, 1, "Hello."), seg("x", 1, 1.1, "  "), seg("b", 2, 3, "Thank you.")]);
    expect(sentencesToText(out)).toBe("Hello. Thank you.");
    expect(out).toHaveLength(2);
  });

  it("detects a translation that stops mid-sentence", () => {
    expect(endsMidSentence("E. coli is a type of bacteria found in")).toBe(true);
    expect(endsMidSentence("It is found in the intestines.")).toBe(false);
    expect(endsMidSentence("")).toBe(false);
  });
});

describe("gate", () => {
  const ok = { status: "completed" as const, text: "Please move my appointment to Friday.", confidence: 0.97, durationSec: 10, segments: [{ start: 0.3, end: 9.5 }] };

  it("clears a confident, complete translation", () => {
    expect(gate(ok)).toMatchObject({ verdict: "clear", reasons: [] });
  });

  it("asks for a new recording when nothing was recognized", () => {
    const r = gate({ ...ok, text: "", confidence: null, segments: [] });
    expect(r.verdict).toBe("resign");
    expect(r.reasons[0].code).toBe("nothing_recognized");
  });

  it("asks for a new recording when the job failed", () => {
    expect(gate({ ...ok, status: "failed", text: null }).reasons[0].code).toBe("job_failed");
  });

  it("flags medium and low confidence with different reasons", () => {
    expect(gate({ ...ok, confidence: GATE.clearConfidence - 0.01 }).reasons.map((r) => r.code)).toEqual(["medium_confidence"]);
    expect(gate({ ...ok, confidence: GATE.lowConfidence - 0.01 }).reasons.map((r) => r.code)).toEqual(["low_confidence"]);
    expect(gate({ ...ok, confidence: GATE.clearConfidence }).verdict).toBe("clear");
  });

  it("flags text that covers only a sliver of the video (the 'I don't know.' case)", () => {
    const r = gate({ status: "completed", text: "I don't know.", confidence: 0.5, durationSec: 9.7, segments: [{ start: 0.834, end: 1.068 }] });
    expect(r.verdict).toBe("check");
    expect(r.reasons.map((x) => x.code)).toEqual(["low_confidence", "partial_coverage"]);
    expect(r.coverage).toBeLessThan(0.05);
  });

  it("does not judge coverage on very short clips", () => {
    expect(gate({ status: "completed", text: "Cook.", confidence: 0.997, durationSec: 1.7, segments: [{ start: 0.8, end: 1.4 }] }).verdict).toBe("clear");
  });

  it("flags a cut-off ending, a missing score and a second attempt", () => {
    expect(gate({ ...ok, text: "It is found in" }).reasons.map((r) => r.code)).toEqual(["ends_mid_sentence"]);
    expect(gate({ ...ok, confidence: null }).reasons.map((r) => r.code)).toEqual(["no_confidence"]);
    expect(gate({ ...ok, secondOpinion: true }).reasons.map((r) => r.code)).toEqual(["second_opinion"]);
  });

  it("computes coverage from the first to the last segment", () => {
    expect(coverageOf([{ start: 1, end: 3 }, { start: 5, end: 9 }], 10)).toBeCloseTo(0.8);
    expect(coverageOf([], 10)).toBeNull();
    expect(coverageOf([{ start: 0, end: 1 }], null)).toBeNull();
  });
});

describe("retry policy", () => {
  it("starts with the desk's model", () => {
    expect(nextModel("iris.5.glance", [])).toBe("iris.5.glance");
  });
  it("does not retry an empty result: silence is the answer", () => {
    expect(nextModel("iris.5.glance", [{ model: "iris.5.glance", outcome: "empty" }])).toBeNull();
  });
  it("retries a failed job once, on another IRIS 5 tier", () => {
    expect(nextModel("iris.5.glance", [{ model: "iris.5.glance", outcome: "failed" }])).toBe("iris.5.gaze");
    expect(nextModel("iris.5.gaze", [{ model: "iris.5.gaze", outcome: "failed" }])).toBe("iris.5.glance");
    expect(nextModel("iris.5.glance", [{ model: "iris.5.glance", outcome: "failed" }, { model: "iris.5.gaze", outcome: "failed" }])).toBeNull();
  });
  it("does not retry a failure that is about the file itself", () => {
    expect(nextModel("iris.5.gaze", [{ model: "iris.5.gaze", outcome: "failed", error: { code: "unsupported_media" } }])).toBeNull();
    expect(nextModel("iris.5.gaze", [{ model: "iris.5.gaze", outcome: "failed", error: { code: "processing_failed" } }])).toBe("iris.5.glance");
  });
  it("never starts a second job while one is running or done", () => {
    expect(nextModel("iris.5.glance", [{ model: "iris.5.glance", outcome: "running" }])).toBeNull();
    expect(nextModel("iris.5.glance", [{ model: "iris.5.glance", outcome: "ok" }])).toBeNull();
  });
  it("never falls back to the older slr.4 model", () => {
    for (const outcome of ["empty", "failed"] as const) expect(nextModel("iris.5.glance", [{ model: "iris.5.glance", outcome }])).not.toBe("slr.4.md");
  });
});

describe("triage", () => {
  it("sorts by topic and sends it to that department", () => {
    expect(triage("I need to reschedule my appointment to Friday at 3 PM.")).toMatchObject({ topic: "appointment", department: "Front desk", urgency: "routine" });
    expect(triage("I was charged twice on my bill.")).toMatchObject({ topic: "billing", department: "Billing" });
    expect(triage("My heater is broken.")).toMatchObject({ topic: "repair", department: "Maintenance" });
    expect(triage("Thanks.")).toMatchObject({ topic: "other" });
  });

  it("uses the desk's own department names", () => {
    expect(triage("I need a refill.", { prescription: "Dispensary" }).department).toBe("Dispensary");
  });

  it("marks same-day needs and says why", () => {
    const t = triage("I ran out of my medication.");
    expect(t.urgency).toBe("today");
    expect(t.because[0]).toContain("ran out");
    expect(t.needsLiveHelp).toBe(false);
  });

  it("marks the details of whatever text it is given, so a fixed word replaces the wrong one", () => {
    const words = (text: string) => triage(text).details.map((d) => d.text);
    expect(words("Move my appointment from Tuesday at 3 PM to Wednesday.")).toEqual(["Tuesday", "3 PM", "Wednesday"]);
    expect(words("Move my appointment from Tuesday at 3 PM to Friday.")).toEqual(["Tuesday", "3 PM", "Friday"]);
  });

  it("marks a hyphenated amount whole, not a bare digit", () => {
    const words = triage("In winter, follow the 2-hour rule: don't leave food out for more than two hours.").details.map((d) => d.text);
    expect(words).toContain("2-hour");
    expect(words).not.toContain("2");
  });

  it("routes an emergency to live help instead of a reply", () => {
    const t = triage("I smell gas in my apartment.");
    expect(t.urgency).toBe("emergency");
    expect(t.needsLiveHelp).toBe(true);
  });

  it("treats a plain call for help as an emergency even when the cause was lost in translation", () => {
    // IRIS 5 read a signed "I have chest pain" as "I'm in pain". The call for help still gets through.
    expect(triage("I'm in pain and I feel dizzy. I need help now.")).toMatchObject({ urgency: "emergency", needsLiveHelp: true });
  });

  it.each([
    "I think I am having a heart attack",
    "My chest hurts and I feel dizzy",
    "I am having trouble breathing",
    "I took too many pills",
    "My son passed out and is not responding",
    "There is smoke in the hallway",
    "I smell gas in my apartment",
    "She is having an allergic reaction",
    "I can\u2019t breathe",
    "I cant breathe",
    "It won\u2019t stop bleeding",
  ])("treats %j as an emergency", (text) => {
    expect(triage(text)).toMatchObject({ urgency: "emergency", needsLiveHelp: true });
  });

  it.each(["This is not an emergency, I just need a new appointment.", "I have no chest pain today, only a cough.", "The fireplace in the lobby looks nice.", "Can I get a refill?"])("does not raise an emergency for %j", (text) => {
    expect(triage(text).urgency).not.toBe("emergency");
  });

  it("finds the details staff should verify, without overlaps", () => {
    const text = "Live chat is available from 10 to 4, Monday through Friday. Call 1-888-674-6854 by 3:30 PM. It costs $25.50 and takes two hours at 160 degrees.";
    const found = findDetails(text);
    expect(found.map((d) => [d.kind, d.text])).toEqual([
      ["time", "from 10 to 4"],
      ["date", "Monday"],
      ["date", "Friday"],
      ["phone", "1-888-674-6854"],
      ["time", "3:30 PM"],
      ["money", "$25.50"],
      ["amount", "two hours"],
      ["amount", "160 degrees"],
    ]);
    for (const d of found) expect(text.slice(d.index, d.index + d.text.length)).toBe(d.text);
  });

  it("marks email addresses and web addresses, which fingerspelling often garbles", () => {
    expect(findDetails("Send an email to signfsis@fsis.usda.gov or visit www.fsis.usda.gov.").map((d) => [d.kind, d.text])).toEqual([
      ["email", "signfsis@fsis.usda.gov"],
      ["link", "www.fsis.usda.gov"],
    ]);
    expect(findDetails("Ask at askkaren.gov.").map((d) => d.text)).toEqual(["askkaren.gov"]);
  });

  it("finds nothing in a message without numbers or dates", () => {
    expect(findDetails("Thank you for your help.")).toEqual([]);
  });
});

describe("read-back comparison", () => {
  it("treats different spellings of the same time, amount and number as equal", () => {
    expect(missingDetails("Come on Friday at 3 PM. It costs $25.", "Please come Friday at 3:00 p.m. The cost is 25 dollars.")).toEqual([]);
    expect(missingDetails("Take two tablets.", "Take 2 tablets.")).toEqual([]);
  });
  it("lists what did not come back, once each, in order", () => {
    expect(missingDetails("Friday at 3 PM or Friday at 5 PM. Call 555-010-9999.", "Wednesday at 3 PM. Call 555-010-9990.")).toEqual(["Friday", "5 PM", "555-010-9999"]);
  });
  it("has nothing to check in a reply without details", () => {
    expect(missingDetails("Thank you. We got your message.", "Thanks, message received.")).toEqual([]);
  });
});

describe("plain-language check", () => {
  it("passes a short literal reply", () => {
    expect(checkPlainLanguage("Your appointment is moved to Friday at 3 PM. Please confirm.")).toEqual([]);
  });
  it("catches idioms, abbreviations and long sentences", () => {
    const issues = checkPlainLanguage("We will touch base ASAP. Unfortunately the doctor that you normally see is away this week so we would like to offer you a different doctor at the same time instead.");
    expect(issues.map((i) => i.kind).sort()).toEqual(["abbreviation", "idiom", "long_sentence"]);
    expect(issues.find((i) => i.kind === "idiom")?.advice).toContain("contact");
  });
  it("ignores an empty reply", () => {
    expect(checkPlainLanguage("   ")).toEqual([]);
  });
});
