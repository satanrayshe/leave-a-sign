import { describe, expect, it } from "vitest";
import { createAgreedStore } from "../lib/agreed";

/** A stand-in for the browser's localStorage. */
function memory(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k), data };
}

describe("agreement to the Sign-Speak terms, shared by every box on a page", () => {
  it("starts unticked", () => {
    expect(createAgreedStore(memory()).get()).toBe(false);
  });
  it("starts ticked when this device agreed before", () => {
    expect(createAgreedStore(memory({ "las:agreed": "1" })).get()).toBe(true);
  });
  it("tells every box on the page when one of them is ticked", () => {
    const store = createAgreedStore(memory());
    const seen: boolean[] = [];
    store.subscribe(() => seen.push(store.get()));
    store.subscribe(() => seen.push(store.get()));
    store.set(true);
    expect(seen).toEqual([true, true]);
  });
  it("remembers a tick and forgets it when unticked", () => {
    const m = memory();
    const store = createAgreedStore(m);
    store.set(true);
    expect(m.data.get("las:agreed")).toBe("1");
    store.set(false);
    expect(m.data.has("las:agreed")).toBe(false);
    expect(store.get()).toBe(false);
  });
  it("stops telling a box that has gone", () => {
    const store = createAgreedStore(memory());
    let calls = 0;
    const off = store.subscribe(() => calls++);
    off();
    store.set(true);
    expect(calls).toBe(0);
  });
  it("still works where storage is refused", () => {
    const refuse = () => { throw new Error("private mode"); };
    const store = createAgreedStore({ getItem: refuse, setItem: refuse, removeItem: refuse });
    expect(store.get()).toBe(false);
    store.set(true);
    expect(store.get()).toBe(true);
  });
  it("picks up a change made in another tab", () => {
    const m = memory();
    const store = createAgreedStore(m);
    let calls = 0;
    store.subscribe(() => calls++);
    m.setItem("las:agreed", "1");
    store.refresh();
    expect(store.get()).toBe(true);
    expect(calls).toBe(1);
  });
  it("keeps an agreement that could not be saved when storage is read again", () => {
    const refuse = () => { throw new Error("private mode"); };
    const store = createAgreedStore({ getItem: () => null, setItem: refuse, removeItem: refuse });
    store.set(true);
    store.refresh();
    expect(store.get()).toBe(true);
  });
});
