import { describe, expect, it } from "vitest";
import { toCsv, toSrt, toVtt } from "@/lib/export";

const cues = [
  { start: 0.3, end: 8.809, text: "Visit the website." },
  { start: 3661.5, end: 3662, text: "Thank you." },
];

describe("caption export", () => {
  it("writes SRT with comma milliseconds and numbered cues", () => {
    expect(toSrt(cues)).toBe("1\n00:00:00,300 --> 00:00:08,809\nVisit the website.\n\n2\n01:01:01,500 --> 01:01:02,000\nThank you.\n");
  });
  it("writes WebVTT with a header and dot milliseconds", () => {
    expect(toVtt(cues).startsWith("WEBVTT\n\n00:00:00.300 --> 00:00:08.809\nVisit the website.\n")).toBe(true);
  });
});

describe("CSV export", () => {
  it("quotes commas, quotes and newlines", () => {
    expect(toCsv([{ a: 'He said "hi", twice', b: "line\nbreak", c: 3 }])).toBe('a,b,c\r\n"He said ""hi"", twice","line\nbreak",3\r\n');
  });
  it("defuses cells a spreadsheet would run as a formula", () => {
    expect(toCsv([{ message: "=HYPERLINK(\"http://x\")" }])).toContain("\"'=HYPERLINK");
    expect(toCsv([{ message: "+1 555" }])).toContain("'+1 555");
  });
  it("returns nothing for no rows", () => {
    expect(toCsv([])).toBe("");
  });
});
