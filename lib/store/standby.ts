import { createMemoryStore } from "./memory";
import { StorageDown, type Store } from "./types";

/** How long the stand-in is used before the real store is tried again. */
const RETRY_MS = 10 * 60_000;

/**
 * Wraps the real store. When it refuses requests (on the free plan: the month's allowance
 * is used up, and access is then closed for 30 days) documents go to a store in memory, so
 * the pages still load, sample messages still play from the bundled recordings, and the
 * site can say plainly what is and is not working. Media calls keep failing, on purpose.
 */
export function withStandby(real: Store, now: () => number = Date.now): Store {
  const memory = createMemoryStore();
  let downSince = 0;
  const degraded = () => downSince > 0 && now() - downSince < RETRY_MS;
  async function docs<T>(run: (s: Store) => Promise<T>): Promise<T> {
    if (degraded()) return run(memory);
    try {
      const out = await run(real);
      downSince = 0;
      return out;
    } catch (e) {
      if (!(e instanceof StorageDown)) throw e;
      if (!downSince || now() - downSince >= RETRY_MS) console.error("storage refused a request; serving from memory for now");
      downSince = now();
      return run(memory);
    }
  }
  return {
    kind: real.kind,
    degraded,
    read: (p, maxAgeMs) => docs((s) => s.read(p, maxAgeMs)),
    write: (p, value, tag) => docs((s) => s.write(p, value, tag)),
    remove: (paths) => docs((s) => s.remove(paths)),
    uploadTarget: (p, opts) => {
      if (degraded()) throw new StorageDown();
      return real.uploadTarget(p, opts);
    },
    readUrl: (p, ttl) => {
      if (degraded()) throw new StorageDown();
      return real.readUrl(p, ttl);
    },
    readBytes: (p) => (degraded() ? Promise.resolve(null) : real.readBytes(p)),
    size: (p) => (degraded() ? Promise.resolve(null) : real.size(p)),
  };
}
