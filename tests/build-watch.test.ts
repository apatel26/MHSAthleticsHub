import { describe, expect, it } from 'vitest';
import { QUIET_MS, RELOAD_GUARD_MS, shouldReload, type UpdateFacts } from '@/lib/build-watch';

// When an open TV may reload itself for a new release: never mid-workout, never while someone is using it, never in a loop.
const facts = (over: Partial<UpdateFacts> = {}): UpdateFacts => ({ running: 'build-1', latest: 'build-2', busy: false, quietMs: QUIET_MS, lastReload: null, now: 1_000_000, ...over });

describe('shouldReload', () => {
  it('reloads when a newer version is live and the TV is idle and untouched', () => {
    expect(shouldReload(facts())).toBe(true);
    expect(shouldReload(facts({ quietMs: QUIET_MS * 10 }))).toBe(true);
  });

  it('does nothing while the TV is up to date, or has not heard from the server yet', () => {
    expect(shouldReload(facts({ latest: 'build-1' }))).toBe(false);
    expect(shouldReload(facts({ latest: null }))).toBe(false);
  });

  it('waits while a workout is running or paused, however long the screen has been quiet', () => {
    expect(shouldReload(facts({ busy: true, quietMs: 60 * 60_000 }))).toBe(false);
    expect(shouldReload(facts({ busy: false }))).toBe(true); // ...and goes as soon as it has finished
  });

  it('waits while anyone is using the screen (typing a PIN, a remote button, a tap)', () => {
    expect(shouldReload(facts({ quietMs: 0 }))).toBe(false);
    expect(shouldReload(facts({ quietMs: QUIET_MS - 1 }))).toBe(false);
    expect(shouldReload(facts({ quietMs: QUIET_MS }))).toBe(true);
  });

  it('never reloads twice for the same version within ten minutes (no loop if a cache keeps serving the old page)', () => {
    const now = 5_000_000;
    expect(shouldReload(facts({ now, lastReload: { to: 'build-2', at: now - 1000 } }))).toBe(false);
    expect(shouldReload(facts({ now, lastReload: { to: 'build-2', at: now - RELOAD_GUARD_MS + 1 } }))).toBe(false);
    expect(shouldReload(facts({ now, lastReload: { to: 'build-2', at: now - RELOAD_GUARD_MS } }))).toBe(true); // tries again later
  });

  it('a reload for an older version does not block a newer one', () => {
    const now = 5_000_000;
    expect(shouldReload(facts({ now, latest: 'build-3', lastReload: { to: 'build-2', at: now - 1000 } }))).toBe(true);
  });
});
