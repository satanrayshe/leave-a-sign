import path from "node:path";
import { createBlobStore } from "./blob";
import { createFsStore } from "./fs";
import { withStandby } from "./standby";
import { StorageDown, type Store } from "./types";

let store: Store | null = null;

/** A store that refuses everything, as Vercel Blob does once the free plan's monthly allowance is used. For rehearsing that day. */
function refusing(): Store {
  const no = async (): Promise<never> => {
    throw new StorageDown();
  };
  return { kind: "blob", read: no, write: no, remove: no, uploadTarget: no, readUrl: no, readBytes: no, size: no };
}

/** Vercel Blob when its credentials are present, local disk otherwise. STORAGE_DOWN=1 rehearses the store refusing requests. */
export function getStore(): Store {
  if (!store) {
    store =
      process.env.STORAGE_DOWN === "1"
        ? withStandby(refusing())
        : process.env.BLOB_READ_WRITE_TOKEN && process.env.STORE !== "fs"
          ? withStandby(createBlobStore())
          : createFsStore(process.env.DATA_DIR ?? path.join(process.cwd(), ".data"));
  }
  return store;
}

export type { Store } from "./types";
