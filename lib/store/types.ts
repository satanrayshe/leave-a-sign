/**
 * Storage is an append-only set of small JSON documents plus uploaded media.
 * Documents are never overwritten, so there is nothing to lock and nothing to go stale in a cache.
 */
export interface UploadTarget {
  url: string;
  method: "PUT";
  headers: Record<string, string>;
}

export interface Store {
  kind: "blob" | "fs";
  putJson(path: string, value: unknown): Promise<void>;
  getJson<T>(path: string): Promise<T | null>;
  /** Pathnames under a prefix, oldest first. */
  list(prefix: string): Promise<string[]>;
  deletePrefix(prefix: string): Promise<number>;
  /** Where the browser sends a recording directly, without passing through our functions. */
  uploadTarget(path: string, opts: { contentType: string; maxBytes: number }): Promise<UploadTarget>;
  /** A short-lived link for playback, or for Sign-Speak to fetch the video. */
  readUrl(path: string, ttlSeconds: number): Promise<string>;
  readBytes(path: string): Promise<Buffer | null>;
  size(path: string): Promise<number | null>;
}
