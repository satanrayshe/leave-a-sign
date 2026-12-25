/**
 * Storage is a handful of small JSON documents (one per desk, one per day of the
 * allowance ledger) plus uploaded media. A document is read whole and written whole,
 * and a write names the version it was based on, so two writers cannot lose each
 * other's change: the second one is refused, reads again and retries.
 *
 * There is no way to list the store, on purpose. On the free Vercel Blob plan a list or a
 * write is an "advanced operation" (2,000 a month) and an uncached read a "simple" one
 * (10,000 a month), and going over closes the store for 30 days. The counts for a
 * visitor's journey are checked in tests/service.test.ts.
 */
export interface UploadTarget {
  url: string;
  method: "PUT";
  headers: Record<string, string>;
}

export interface Doc<T> {
  value: T;
  /** Version of the document, handed back on write. */
  tag: string;
}

/** The document changed since it was read. Read it again and retry. */
export class Conflict extends Error {
  constructor() {
    super("The document changed since it was read.");
    this.name = "Conflict";
  }
}

/** The storage service refused us (quota used up, store suspended or gone). */
export class StorageDown extends Error {
  constructor(cause?: unknown) {
    super("Storage is not available right now.");
    this.name = "StorageDown";
    this.cause = cause;
  }
}

export interface Store {
  kind: "blob" | "fs" | "memory";
  /** True while the real store is refusing requests and a temporary in-memory one is standing in. */
  degraded?: () => boolean;
  /** A copy up to `maxAgeMs` old may be returned from memory. Writes always check the version. */
  read<T>(path: string, maxAgeMs?: number): Promise<Doc<T> | null>;
  /** `tag` is the version read, or null when the document must not exist yet. Returns the new version. */
  write(path: string, value: unknown, tag: string | null): Promise<string>;
  remove(paths: string[]): Promise<void>;
  /** Where the browser sends a recording directly, without passing through our functions. */
  uploadTarget(path: string, opts: { contentType: string; maxBytes: number }): Promise<UploadTarget>;
  /** A short-lived link for playback, or for Sign-Speak to fetch the video. */
  readUrl(path: string, ttlSeconds: number): Promise<string>;
  readBytes(path: string): Promise<Buffer | null>;
  size(path: string): Promise<number | null>;
}

/** Reads, changes and writes one document, again from a fresh copy if someone else wrote in between. */
export async function mutate<T>(store: Store, path: string, change: (current: T | null) => T | null): Promise<T | null> {
  for (let attempt = 0; attempt < 12; attempt++) {
    // Writers that collided wait a different, growing moment each, so they stop colliding.
    if (attempt > 0) await new Promise((r) => setTimeout(r, Math.random() * 40 * attempt));
    // The first try may use the copy this request has just read. A refused write is counted
    // by the storage plan like any other, so an older copy is not worth the risk.
    const doc = await store.read<T>(path, attempt === 0 ? 1000 : 0);
    const next = change(doc ? structuredClone(doc.value) : null);
    if (next === null) return doc?.value ?? null;
    try {
      await store.write(path, next, doc?.tag ?? null);
      return next;
    } catch (e) {
      if (!(e instanceof Conflict)) throw e;
    }
  }
  throw new Conflict();
}
