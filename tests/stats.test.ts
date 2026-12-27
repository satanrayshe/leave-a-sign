import { describe, expect, it } from "vitest";
import { lostFacts, median } from "../eval/stats";

describe("median", () => {
  it("is the middle value of an odd count", () => {
    expect(median([3, 1, 2])).toBe(2);
  });
  it("is the mean of the two middle values of an even count", () => {
    expect(median([1, 2, 3, 10])).toBe(2.5);
  });
  it("does not depend on the order given", () => {
    expect(median([10, 1, 3, 2])).toBe(2.5);
  });
  it("is the value itself for one number", () => {
    expect(median([0.7])).toBe(0.7);
  });
  it("is not a number for an empty list", () => {
    expect(Number.isNaN(median([]))).toBe(true);
  });
});

describe("lostFacts", () => {
  const facts = ["(not|no|never|don'?t|isn'?t)\\b[^.]*emergenc", "911|nine[- ]one[- ]one"];
  it("is empty when every fact is in the text", () => {
    expect(lostFacts("This isn't for emergencies. Text 911.", facts)).toEqual([]);
  });
  it("names each fact the text does not carry", () => {
    expect(lostFacts("This is for emergencies. Text 911.", facts)).toEqual([facts[0]]);
  });
  it("ignores letter case", () => {
    expect(lostFacts("NOT FOR EMERGENCIES. TEXT NINE-ONE-ONE.", facts)).toEqual([]);
  });
  it("loses every fact when nothing came back", () => {
    expect(lostFacts("", facts)).toEqual(facts);
  });
});
