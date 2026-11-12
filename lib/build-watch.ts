// Isomorphic and pure: when may an open TV reload itself because a new version of the app has been released?
// A reload must never interrupt anyone, so it waits for a quiet moment, and it can never loop.

/** Nobody has touched the screen for this long (typing a PIN, a remote button, a tap on the controls). */
export const QUIET_MS = 20_000;
/** After reloading for a version, do not reload for that same version again for this long (a stuck cache must not cause a loop). */
export const RELOAD_GUARD_MS = 10 * 60_000;

export interface UpdateFacts {
  /** The version this page was loaded from. */
  running: string;
  /** The newest version the server has reported, or null if it has not said yet. */
  latest: string | null;
  /** A workout is running or paused on this screen. */
  busy: boolean;
  /** Milliseconds since anyone last touched the screen. */
  quietMs: number;
  /** The last time this screen reloaded itself for an update. */
  lastReload: { to: string; at: number } | null;
  now: number;
}

export function shouldReload(f: UpdateFacts): boolean {
  if (!f.latest || f.latest === f.running) return false; // up to date, or not known yet
  if (f.busy) return false; // never in the middle of a workout: wait for it to finish
  if (f.quietMs < QUIET_MS) return false; // someone is using the screen
  if (f.lastReload && f.lastReload.to === f.latest && f.now - f.lastReload.at < RELOAD_GUARD_MS) return false; // already tried this one
  return true;
}
