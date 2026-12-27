import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { INSTRUCTIONS, INSTRUCTIONS_LABEL } from "../lib/instructions";

const root = join(import.meta.dirname, "..");
const records = readdirSync(join(root, "eval/instructions")).map((f) => JSON.parse(readFileSync(join(root, "eval/instructions", f), "utf8")) as { id: string; text: string; lost: string[] });

describe("signed instruction clips on the signer's page", () => {
  it("shows at most three", () => {
    expect(INSTRUCTIONS.length).toBeGreaterThan(0);
    expect(INSTRUCTIONS.length).toBeLessThanOrEqual(3);
  });
  it.each(INSTRUCTIONS)("$id: the English shown is the text the clip was signed from, and its read-back lost no fact", (item) => {
    const kept = records.filter((r) => r.id === item.id && r.lost.length === 0);
    expect(kept.map((r) => r.text)).toContain(item.text);
  });
  it.each(INSTRUCTIONS)("$id: the video and its still are in the site", (item) => {
    expect(existsSync(join(root, "public", item.video))).toBe(true);
    expect(existsSync(join(root, "public", item.poster))).toBe(true);
  });
  it("says who signed and that no fluent signer has checked them", () => {
    expect(INSTRUCTIONS_LABEL).toBe("Signed by an avatar. Not yet checked by a fluent signer.");
  });
});

describe("the recording instruction", () => {
  it("names the same length limit the recorder enforces", async () => {
    const { LIMITS } = await import("../lib/limits");
    expect(INSTRUCTIONS.find((i) => i.id === "i1")?.text).toContain(`${LIMITS.maxRecordSeconds} seconds`);
  });
});
