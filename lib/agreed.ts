/**
 * Whether this device has agreed to Sign-Speak's end-user terms. One value for the whole
 * page, so that every agreement box and every button that waits for it change together.
 */
type Storage = { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void };

export const AGREED_KEY = "las:agreed";
const KEY = AGREED_KEY;

export function createAgreedStore(storage: Storage | null) {
  const listeners = new Set<() => void>();
  const read = () => {
    try {
      return storage?.getItem(KEY) === "1";
    } catch {
      return false; // private mode
    }
  };
  let value = read();
  /** False after a tick that storage refused: the page's own value is then the only copy. */
  let saved = true;
  const change = (v: boolean) => {
    if (v === value) return;
    value = v;
    for (const fn of [...listeners]) fn();
  };
  return {
    get: () => value,
    set(v: boolean) {
      try {
        if (v) storage?.setItem(KEY, "1");
        else storage?.removeItem(KEY);
        saved = true;
      } catch {
        saved = false; // private mode: kept for this page only
      }
      change(v);
    },
    /** Reads storage again, for a change made in another tab. */
    refresh: () => {
      if (saved) change(read());
    },
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
  };
}
