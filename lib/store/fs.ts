import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { Conflict, type Doc, type Store, type UploadTarget } from "./types";

/** Local-disk store for development, tests and self-hosting on one machine. */
export function createFsStore(root: string): Store {
  const abs = (p: string) => {
    const full = path.resolve(root, p);
    if (!full.startsWith(path.resolve(root) + path.sep)) throw new Error("path escapes the store");
    return full;
  };
  const tagOf = (text: string) => createHash("sha1").update(text).digest("hex").slice(0, 16);
  const current = async (p: string) => {
    try {
      return await fs.readFile(abs(p), "utf8");
    } catch {
      return null;
    }
  };
  // One process writes here, so a queue per path is enough to make check-then-write safe.
  const queue = new Map<string, Promise<unknown>>();
  return {
    kind: "fs",
    async read<T>(p: string): Promise<Doc<T> | null> {
      const text = await current(p);
      if (text === null) return null;
      try {
        return { value: JSON.parse(text) as T, tag: tagOf(text) };
      } catch {
        return null;
      }
    },
    write(p, value, tag) {
      const run = (queue.get(p) ?? Promise.resolve()).catch(() => {}).then(async () => {
        const text = await current(p);
        if ((text === null ? null : tagOf(text)) !== tag) throw new Conflict();
        const next = JSON.stringify(value);
        await fs.mkdir(path.dirname(abs(p)), { recursive: true });
        await fs.writeFile(abs(p), next);
        return tagOf(next);
      });
      queue.set(p, run);
      return run;
    },
    async remove(paths) {
      await Promise.all(paths.map((p) => fs.rm(abs(p), { force: true })));
    },
    async uploadTarget(p, opts): Promise<UploadTarget> {
      return { url: `/api/local-media?path=${encodeURIComponent(p)}`, method: "PUT", headers: { "Content-Type": opts.contentType } };
    },
    async readUrl(p) {
      return `/api/local-media?path=${encodeURIComponent(p)}`;
    },
    async readBytes(p) {
      try {
        return await fs.readFile(abs(p));
      } catch {
        return null;
      }
    },
    async size(p) {
      try {
        return (await fs.stat(abs(p))).size;
      } catch {
        return null;
      }
    },
  };
}
