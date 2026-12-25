import { promises as fs } from "node:fs";
import path from "node:path";
import type { Store, UploadTarget } from "./types";

/** Local-disk store for development, tests and self-hosting on one machine. */
export function createFsStore(root: string): Store {
  const abs = (p: string) => {
    const full = path.resolve(root, p);
    if (!full.startsWith(path.resolve(root) + path.sep)) throw new Error("path escapes the store");
    return full;
  };
  async function walk(dir: string, out: string[]) {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) await walk(full, out);
      else out.push(path.relative(root, full).split(path.sep).join("/"));
    }
  }
  return {
    kind: "fs",
    async putJson(p, value) {
      await fs.mkdir(path.dirname(abs(p)), { recursive: true });
      await fs.writeFile(abs(p), JSON.stringify(value));
    },
    async getJson<T>(p: string) {
      try {
        return JSON.parse(await fs.readFile(abs(p), "utf8")) as T;
      } catch {
        return null;
      }
    },
    async list(prefix) {
      const out: string[] = [];
      await walk(root, out);
      return out.filter((p) => p.startsWith(prefix)).sort();
    },
    async deletePrefix(prefix) {
      const paths = await this.list(prefix);
      await Promise.all(paths.map((p) => fs.rm(abs(p), { force: true })));
      return paths.length;
    },
    async uploadTarget(p, opts): Promise<UploadTarget> {
      return {
        url: `/api/local-media?path=${encodeURIComponent(p)}&max=${opts.maxBytes}`,
        method: "PUT",
        headers: { "Content-Type": opts.contentType },
      };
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
