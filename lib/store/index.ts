import path from "node:path";
import { createBlobStore } from "./blob";
import { createFsStore } from "./fs";
import type { Store } from "./types";

let store: Store | null = null;

/** Vercel Blob when its credentials are present, local disk otherwise. */
export function getStore(): Store {
  if (!store) {
    store = process.env.BLOB_READ_WRITE_TOKEN && process.env.STORE !== "fs"
      ? createBlobStore()
      : createFsStore(process.env.DATA_DIR ?? path.join(process.cwd(), ".data"));
  }
  return store;
}

export type { Store } from "./types";
