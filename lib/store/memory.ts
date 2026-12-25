import { Conflict, type Doc, type Store, type UploadTarget } from "./types";

/**
 * Keeps documents in this server instance's memory. It stands in when the real store
 * refuses requests, so the sample messages and a temporary desk keep working. What it
 * holds is gone when the instance stops, and recordings cannot be uploaded to it.
 */
export function createMemoryStore(): Store {
  const docs = new Map<string, { json: string; tag: string }>();
  let n = 0;
  const off = (): never => {
    throw new Error("Recordings cannot be stored right now.");
  };
  return {
    kind: "memory",
    async read<T>(p: string): Promise<Doc<T> | null> {
      const d = docs.get(p);
      return d ? { value: JSON.parse(d.json) as T, tag: d.tag } : null;
    },
    async write(p, value, tag) {
      const d = docs.get(p);
      if ((d?.tag ?? null) !== tag) throw new Conflict();
      const next = `m${++n}`;
      docs.set(p, { json: JSON.stringify(value), tag: next });
      return next;
    },
    async remove(paths) {
      for (const p of paths) docs.delete(p);
    },
    async uploadTarget(): Promise<UploadTarget> {
      return off();
    },
    async readUrl() {
      return off();
    },
    async readBytes() {
      return null;
    },
    async size() {
      return null;
    },
  };
}
