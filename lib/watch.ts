"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * How long to wait before asking the server again when nothing has changed for `idleMs`.
 * Every 6 seconds for the first minute, then slower, and after ten minutes not at all
 * (null): 27 requests, and the page then offers a button. A page left open must not keep
 * spending the storage allowance.
 */
export function nextCheck(idleMs: number): number | null {
  if (idleMs < 60_000) return 6000;
  if (idleMs < 3 * 60_000) return 15_000;
  if (idleMs < 5 * 60_000) return 30_000;
  if (idleMs < 10 * 60_000) return 60_000;
  return null;
}

/** A job in progress is asked about at its own short interval, but not for longer than this without a change. */
export const FAST_FOR_MS = 3 * 60_000;

export interface Checked {
  /** Anything that differs when the data has changed. A change starts the schedule again. */
  sig: string;
  /** A number: a job is running, ask again in that many ms. "slow": waiting on a person, back off. null: nothing is awaited. */
  wait: number | "slow" | null;
}

export function delayAfter(wait: Checked["wait"], idleMs: number): number | null {
  if (wait === null) return null;
  return typeof wait === "number" && idleMs < FAST_FOR_MS ? wait : nextCheck(idleMs);
}

/**
 * Runs `check` now and then on the schedule above, while `key` is not null. A hidden tab
 * asks nothing; showing it again asks at once. `paused` is true once the schedule has run
 * out, and `checkNow` starts it again.
 */
export function useWatch(key: string | null, check: (live: () => boolean) => Promise<Checked>) {
  const [round, setRound] = useState(0);
  const [pausedId, setPausedId] = useState<string | null>(null);
  const fn = useRef(check);
  useEffect(() => {
    fn.current = check;
  });
  const id = key === null ? null : `${key}#${round}`;

  useEffect(() => {
    if (id === null) return;
    let stop = false;
    let running = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let since = Date.now();
    let last: string | null = null;
    const tick = async () => {
      clearTimeout(timer);
      if (stop || running || document.hidden) return;
      running = true;
      let wait: Checked["wait"] = "slow";
      try {
        const r = await fn.current(() => !stop);
        if (r.sig !== last) {
          if (last !== null) since = Date.now();
          last = r.sig;
        }
        wait = r.wait;
      } catch {
        /* a failed request is tried again on the slow schedule */
      }
      running = false;
      if (stop) return;
      const ms = delayAfter(wait, Date.now() - since);
      if (ms !== null) timer = setTimeout(tick, ms);
      else if (wait !== null) setPausedId(id);
    };
    const onShow = () => {
      if (document.hidden) return clearTimeout(timer);
      // Someone is looking at the page again: ask at once, and start the schedule from its quick end.
      setRound((n) => n + 1);
    };
    tick();
    document.addEventListener("visibilitychange", onShow);
    return () => {
      stop = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [id]);

  const checkNow = useCallback(() => setRound((n) => n + 1), []);
  return { paused: id !== null && pausedId === id, checkNow };
}
