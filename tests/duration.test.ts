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

  it("reads a live WebM recording that has no duration, from its last frame", () => {
    // Two clusters of unknown size, starting at 0 and 17 s. The last block sits 2.5 s into the second.
    const cluster = (start: number, blocks: Buffer[]) => Buffer.concat([Buffer.from([0x1f, 0x43, 0xb6, 0x75, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xe7, 0x82, start >> 8, start & 0xff]), ...blocks]);
    const simple = (offset: number) => Buffer.from([0xa3, 0x85, 0x81, offset >> 8, offset & 0xff, 0x80, 0x00]);
    const group = (offset: number) => Buffer.from([0xa0, 0x87, 0xa1, 0x85, 0x81, offset >> 8, offset & 0xff, 0x00, 0x00]);
    const file = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x80]), cluster(0, [simple(0), simple(900)]), cluster(17_000, [simple(0), group(2_500)])]);
    expect(videoSeconds(file)).toBeCloseTo(19.5, 3);
    // Bytes that look like a Duration inside the video data are not believed.
    const noisy = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x80]), cluster(4_000, [Buffer.from([0xa3, 0x8f, 0x81, 0x00, 0x64, 0x80, 0x44, 0x89, 0x88, 0x7f, 1, 2, 3, 4, 5, 6, 7])])]);
    expect(videoSeconds(noisy)).toBeCloseTo(4.1, 3);
  });

  it("reads a fragmented MP4 recording, whose header says zero, from its last fragment", () => {
    const box = (type: string, ...body: Buffer[]) => {
      const data = Buffer.concat(body);
      const head = Buffer.alloc(8);
      head.writeUInt32BE(data.length + 8);
      head.write(type, 4, "latin1");
      return Buffer.concat([head, data]);
    };
    const u32 = (...n: number[]) => Buffer.concat(n.map((v) => { const b = Buffer.alloc(4); b.writeUInt32BE(v); return b; }));
    const moov = box("moov", box("mvhd", u32(0, 0, 0, 1000, 0)), box("trak", box("tkhd", u32(0, 0, 0, 7)), box("mdia", box("mdhd", u32(0, 0, 0, 600, 0)))));
    const moof = (at: number) => box("moof", box("traf", box("tfhd", u32(0, 7)), box("tfdt", u32(0, at))));
    expect(videoSeconds(Buffer.concat([box("ftyp", Buffer.from("isom")), moov, moof(0), box("mdat"), moof(600 * 31), box("mdat")]))).toBeCloseTo(31, 3);
    // With a stated fragment duration, that is used.
    const stated = box("moov", box("mvhd", u32(0, 0, 0, 1000, 0)), box("mvex", box("mehd", u32(0, 52_000))));
    expect(videoSeconds(stated)).toBeCloseTo(52, 3);
  });

  it("says so when the header has no length", () => {
    expect(videoSeconds(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0]))).toBeNull();
    expect(videoSeconds(Buffer.from("not a video"))).toBeNull();
  });
});
