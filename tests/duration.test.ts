import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { videoSeconds } from "../lib/duration";

const clip = (name: string) => readFileSync(join(import.meta.dirname, "..", "public", "samples", name));

describe("reading a video's length from its header", () => {
  it("reads MP4 length", () => {
    expect(videoSeconds(clip("e10.mp4"))).toBeCloseTo(19, 0);
    expect(videoSeconds(clip("v01.mp4"))).toBeCloseTo(4.4, 0);
  });

  it("reads WebM length, in the default and a custom time scale", () => {
    const webm = (scale: number[] | null, duration: number) =>
      Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x80]), scale ? Buffer.from([0x2a, 0xd7, 0xb1, 0x80 | scale.length, ...scale]) : Buffer.alloc(0), Buffer.from([0x44, 0x89, 0x88]), (() => { const b = Buffer.alloc(8); b.writeDoubleBE(duration); return b; })()]);
    expect(videoSeconds(webm(null, 19500))).toBeCloseTo(19.5, 3);
    expect(videoSeconds(webm([0x0f, 0x42, 0x40], 600_000))).toBeCloseTo(600, 3);
  });

  it("says so when the header has no length", () => {
    expect(videoSeconds(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0]))).toBeNull();
    expect(videoSeconds(Buffer.from("not a video"))).toBeNull();
  });
});
