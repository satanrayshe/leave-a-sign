import { BlobAccessError, BlobError, BlobNotFoundError, BlobPreconditionFailedError, BlobServiceNotAvailable, BlobServiceRateLimited, BlobStoreNotFoundError, BlobStoreSuspendedError, del, get, head, issueSignedToken, presignUrl, put } from "@vercel/blob";
import { Conflict, StorageDown, type Doc, type Store, type UploadTarget } from "./types";

/** Errors that mean the store itself is closed to us, as when the plan's monthly allowance is used up. */
const closed = (e: unknown) => e instanceof BlobStoreSuspendedError || e instanceof BlobStoreNotFoundError || e instanceof BlobAccessError;

/**
 * A document large enough to be sent compressed comes back with a weak version tag,
 * W/"abc", and the store refuses a write that names it. The tag it accepts is the same
 * one without the prefix.
 */
export const strongTag = (etag: string) => etag.replace(/^W\//, "");

async function guard<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (closed(e)) throw new StorageDown(e);
    throw e;
  }
}

/**
 * Private Vercel Blob store. Nothing in it has a public URL: playback and the
 * Sign-Speak fetch both use links that expire.
 */
export function createBlobStore(): Store {
  const access = "private" as const;
  // The last copy seen of each document. A poll may be answered from it; a write is always checked against the store.
  const seen = new Map<string, { at: number; doc: Doc<unknown> | null }>();
  // Counts the writes to each path, so a read that was under way during one does not put the older copy back.
  const written = new Map<string, number>();
  const wrote = (p: string) => written.set(p, (written.get(p) ?? 0) + 1);
  let readToken: Awaited<ReturnType<typeof issueSignedToken>> | null = null;
  return {
    kind: "blob",
    async read<T>(p: string, maxAgeMs = 0): Promise<Doc<T> | null> {
      const kept = seen.get(p);
      if (kept && Date.now() - kept.at <= maxAgeMs) return kept.doc as Doc<T> | null;
      const started = Date.now();
      const before = written.get(p) ?? 0;
      const doc = await guard(async () => {
        // Documents are overwritten, so the CDN copy cannot be trusted: read the origin.
        const res = await get(p, { access, useCache: false }).catch((e) => {
          if (e instanceof BlobNotFoundError) return null;
          throw e;
        });
        if (!res || res.statusCode !== 200 || !res.stream) return null;
        return { value: (await new Response(res.stream).json()) as T, tag: strongTag(res.blob.etag) };
      });
      const newer = seen.get(p);
      if ((written.get(p) ?? 0) === before && !(newer && newer.at > started)) seen.set(p, { at: started, doc });
      return doc;
    },
    async write(p, value, tag) {
      try {
        const res = await put(p, JSON.stringify(value), { access, contentType: "application/json", addRandomSuffix: false, cacheControlMaxAge: 60, ...(tag ? { ifMatch: tag } : { allowOverwrite: false }) });
        wrote(p);
        seen.set(p, { at: Date.now(), doc: { value: structuredClone(value), tag: res.etag } });
        return res.etag;
      } catch (e) {
        wrote(p);
        seen.delete(p);
        if (closed(e)) throw new StorageDown(e);
        if (e instanceof BlobPreconditionFailedError) throw new Conflict();
        // A document that had to be new was refused: if it is there now, someone else made it first.
        if (tag === null && e instanceof BlobError && !(e instanceof BlobServiceRateLimited) && !(e instanceof BlobServiceNotAvailable) && (await this.read(p))) throw new Conflict();
        throw e;
      }
    },
    async remove(paths) {
      if (paths.length) await guard(() => del(paths));
      for (const p of paths) {
        wrote(p);
        seen.delete(p);
      }
    },
    async uploadTarget(p, opts): Promise<UploadTarget> {
      return guard(async () => {
        const validUntil = Date.now() + 10 * 60_000;
        const token = await issueSignedToken({ pathname: p, operations: ["put"], validUntil });
        const { presignedUrl } = await presignUrl(token, {
          access,
          operation: "put",
          pathname: p,
          validUntil,
          allowedContentTypes: [opts.contentType],
          maximumSizeInBytes: opts.maxBytes,
          addRandomSuffix: false,
          allowOverwrite: false,
        });
        return { url: presignedUrl, method: "PUT", headers: { "Content-Type": opts.contentType } };
      });
    },
    async readUrl(p, ttlSeconds) {
      return guard(async () => {
        // One store-wide read delegation is reused for an hour; each link is then signed
        // locally for its own path and its own (shorter) lifetime.
        if (!readToken || readToken.validUntil - Date.now() < (ttlSeconds + 60) * 1000) {
          readToken = await issueSignedToken({ pathname: "*", operations: ["get"], validUntil: Date.now() + 60 * 60_000 });
        }
        const validUntil = Math.min(Date.now() + ttlSeconds * 1000, readToken.validUntil);
        const { presignedUrl } = await presignUrl(readToken, { access, operation: "get", pathname: p, validUntil });
        return presignedUrl;
      });
    },
    async readBytes(p) {
      return guard(async () => {
        const res = await get(p, { access }).catch((e) => {
          if (e instanceof BlobNotFoundError) return null;
          throw e;
        });
        if (!res || res.statusCode !== 200 || !res.stream) return null;
        return Buffer.from(await new Response(res.stream).arrayBuffer());
      });
    },
    async size(p) {
      try {
        return (await head(p)).size;
      } catch (e) {
        if (closed(e)) throw new StorageDown(e);
        return null;
      }
    },
  };
}
