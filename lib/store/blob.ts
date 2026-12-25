import { BlobNotFoundError, del, get, head, issueSignedToken, list, presignUrl, put } from "@vercel/blob";
import type { Store, UploadTarget } from "./types";

/**
 * Private Vercel Blob store. Nothing in it has a public URL: playback and the
 * Sign-Speak fetch both use links that expire.
 */
export function createBlobStore(): Store {
  const access = "private" as const;
  const cache = new Map<string, unknown>();
  let readToken: Awaited<ReturnType<typeof issueSignedToken>> | null = null;
  return {
    kind: "blob",
    async putJson(p, value) {
      await put(p, JSON.stringify(value), { access, contentType: "application/json", addRandomSuffix: false, allowOverwrite: false });
      cache.set(p, value);
    },
    async getJson<T>(p: string) {
      if (cache.has(p)) return cache.get(p) as T;
      const res = await get(p, { access }).catch((e) => {
        if (e instanceof BlobNotFoundError) return null;
        throw e;
      });
      if (!res || res.statusCode !== 200 || !res.stream) return null;
      const value = (await new Response(res.stream).json()) as T;
      cache.set(p, value);
      return value;
    },
    async list(prefix) {
      const out: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await list({ prefix, cursor, limit: 1000 });
        out.push(...page.blobs.map((b) => b.pathname));
        cursor = page.hasMore ? page.cursor : undefined;
      } while (cursor);
      return out.sort();
    },
    async deletePrefix(prefix) {
      const paths = await this.list(prefix);
      if (paths.length) await del(paths);
      for (const p of paths) cache.delete(p);
      return paths.length;
    },
    async uploadTarget(p, opts): Promise<UploadTarget> {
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
    },
    async readUrl(p, ttlSeconds) {
      // One store-wide read delegation is reused for an hour; each link is then signed
      // locally for its own path and its own (shorter) lifetime.
      if (!readToken || readToken.validUntil - Date.now() < (ttlSeconds + 60) * 1000) {
        readToken = await issueSignedToken({ pathname: "*", operations: ["get"], validUntil: Date.now() + 60 * 60_000 });
      }
      const validUntil = Math.min(Date.now() + ttlSeconds * 1000, readToken.validUntil);
      const { presignedUrl } = await presignUrl(readToken, { access, operation: "get", pathname: p, validUntil });
      return presignedUrl;
    },
    async readBytes(p) {
      const res = await get(p, { access });
      if (!res || res.statusCode !== 200 || !res.stream) return null;
      return Buffer.from(await new Response(res.stream).arrayBuffer());
    },
    async size(p) {
      try {
        return (await head(p)).size;
      } catch {
        return null;
      }
    },
  };
}
