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
  // One process uses this store, so taking turns per path is enough: a read never sees a
  // half-written file, and check-then-write cannot be interleaved.
  const queue = new Map<string, Promise<unknown>>();
  const turn = <T>(p: string, run: () => Promise<T>): Promise<T> => {
    const next = (queue.get(p) ?? Promise.resolve()).catch(() => {}).then(run);
    queue.set(p, next);
    return next;
  };
  return {
    kind: "fs",
    read<T>(p: string): Promise<Doc<T> | null> {
      return turn(p, async () => {
        const text = await current(p);
        return text === null ? null : { value: JSON.parse(text) as T, tag: tagOf(text) };
      });
    },
    write(p, value, tag) {
      return turn(p, async () => {
        const text = await current(p);
        if ((text === null ? null : tagOf(text)) !== tag) throw new Conflict();
        const next = JSON.stringify(value);
        // Written beside the target and renamed over it, so a stop half-way leaves the old file whole.
        await fs.mkdir(path.dirname(abs(p)), { recursive: true });
        const tmp = `${abs(p)}.${process.pid}.tmp`;
        await fs.writeFile(tmp, next);
        await fs.rename(tmp, abs(p));
        return tagOf(next);
      });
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
