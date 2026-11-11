import { describe, expect, it } from 'vitest';
import { applyCommand, completedAt, expandPlan, IDLE_STATE, resolve, type PlanNode, type TimerState } from '@/lib/timer/engine';
import { commandSchema } from '@/lib/timer/schema';
import { DEFAULT_TV_SETTINGS, mergeSettings, tvSettingsSchema } from '@/lib/tv-settings';
import { formatClockCountdown, secondsUntilToday } from '@/lib/time';

const block = (id: string, seconds: number): PlanNode => ({ type: 'block', id, label: id, kind: 'work', seconds }) as PlanNode;
const T0 = 1_000_000;
const plan: PlanNode[] = [block('a', 10), block('b', 20)]; // 30 seconds in all

function started(): TimerState {
  return applyCommand(IDLE_STATE, { type: 'start', sessionId: null, title: 'T', team: 'X', steps: expandPlan(plan) }, T0);
}

describe('when a workout finished (drives the 15 second "complete" screen)', () => {
  it('is null while idle or still running', () => {
    expect(completedAt(IDLE_STATE, T0)).toBeNull();
    expect(completedAt(started(), T0 + 5_000)).toBeNull();
    expect(completedAt(started(), T0 + 29_999)).toBeNull();
  });

  it('is the exact end of the last block when the timer runs out by itself', () => {
    expect(completedAt(started(), T0 + 30_000)).toBe(T0 + 30_000);
    expect(completedAt(started(), T0 + 600_000)).toBe(T0 + 30_000); // however long ago it finished
  });

  it('is the moment a coach pressed Next on the last block', () => {
    let s = applyCommand(started(), { type: 'next' }, T0 + 1_000);
    s = applyCommand(s, { type: 'next' }, T0 + 2_000);
    expect(s.status).toBe('done');
    expect(completedAt(s, T0 + 99_000)).toBe(T0 + 2_000);
  });

  it('stays the true end time even if someone presses pause long after it finished', () => {
    const s = applyCommand(started(), { type: 'pause' }, T0 + 50_000);
    expect(s.status).toBe('done');
    expect(completedAt(s, T0 + 51_000)).toBe(T0 + 30_000);
  });
});

describe('Switch groups signal', () => {
  it('does nothing when no workout is running', () => {
    expect(applyCommand(IDLE_STATE, { type: 'switch' }, T0)).toBe(IDLE_STATE);
  });

  it('records when it was pressed without moving the timer', () => {
    const s = started();
    const t = T0 + 12_000;
    const sw = applyCommand(s, { type: 'switch' }, t);
    expect(sw.signal).toEqual({ at: t });
    expect(sw.version).toBe(s.version + 1);
    expect(resolve(sw, t)).toEqual(resolve(s, t)); // same block, same time left
    expect(sw.status).toBe('running');
  });

  it('a second press replaces the first, and a new workout or stop clears it', () => {
    let s = applyCommand(started(), { type: 'switch' }, T0 + 1_000);
    s = applyCommand(s, { type: 'switch' }, T0 + 9_000);
    expect(s.signal).toEqual({ at: T0 + 9_000 });
    expect(applyCommand(s, { type: 'stop' }, T0 + 10_000).signal).toBeUndefined();
    expect(applyCommand(s, { type: 'start', sessionId: null, title: 'N', team: 'Y', steps: expandPlan(plan) }, T0 + 10_000).signal).toBeUndefined();
  });

  it('is an accepted command with no extra fields', () => {
    expect(commandSchema.safeParse({ type: 'switch' }).success).toBe(true);
    expect(commandSchema.safeParse({ type: 'switch', to: 'everyone' }).success).toBe(false);
  });

  it('an older saved timer (without a signal) still works', () => {
    const old = { ...started() } as TimerState;
    delete (old as { signal?: unknown }).signal;
    expect(applyCommand(old, { type: 'switch' }, T0 + 1_000).signal).toEqual({ at: T0 + 1_000 });
  });
});

describe('TV settings: preview, completion and quotes', () => {
  it('shows what is next for 15 seconds and keeps "complete" up for 15 seconds by default', () => {
    expect(DEFAULT_TV_SETTINGS.nextPreview).toEqual({ enabled: true, seconds: 15 });
    expect(DEFAULT_TV_SETTINGS.complete).toEqual({ seconds: 15 });
    expect(DEFAULT_TV_SETTINGS.idle.showCountdown).toBe(true);
  });

  it('fills in the new options for a TV saved before they existed', () => {
    const merged = mergeSettings({ side: 'left', idle: { quoteSeconds: 20 } });
    expect(merged.side).toBe('left');
    expect(merged.idle.quoteSeconds).toBe(20);
    expect(merged.nextPreview).toEqual({ enabled: true, seconds: 15 });
    expect(merged.complete.seconds).toBe(15);
  });

  it('ignores the old "only these quotes" list, so a TV that was limited to two quotes now shows them all', () => {
    const legacy = { idle: { quoteIds: ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'], quoteSeconds: 9 } };
    const merged = mergeSettings(legacy);
    expect(merged.idle.hiddenQuoteIds).toEqual([]);
    expect('quoteIds' in merged.idle).toBe(false);
    expect(merged.idle.quoteSeconds).toBe(9);
  });

  it('keeps the quotes someone chose to hide on one TV', () => {
    const hidden = ['33333333-3333-4333-8333-333333333333'];
    expect(mergeSettings({ idle: { hiddenQuoteIds: hidden } }).idle.hiddenQuoteIds).toEqual(hidden);
  });

  it('keeps sensible limits', () => {
    const bad = (patch: object) => tvSettingsSchema.safeParse({ ...DEFAULT_TV_SETTINGS, ...patch }).success;
    expect(bad({ nextPreview: { enabled: true, seconds: 4 } })).toBe(false);
    expect(bad({ nextPreview: { enabled: true, seconds: 61 } })).toBe(false);
    expect(bad({ nextPreview: { enabled: false, seconds: 30 } })).toBe(true);
    expect(bad({ complete: { seconds: 4 } })).toBe(false);
    expect(bad({ complete: { seconds: 121 } })).toBe(false);
    expect(bad({ complete: { seconds: 60 } })).toBe(true);
    expect(bad({ idle: { ...DEFAULT_TV_SETTINGS.idle, hiddenQuoteIds: ['not-an-id'] } })).toBe(false);
  });

  it('rejects the removed quoteIds field instead of silently accepting it', () => {
    expect(tvSettingsSchema.safeParse({ ...DEFAULT_TV_SETTINGS, idle: { ...DEFAULT_TV_SETTINGS.idle, quoteIds: null } }).success).toBe(false);
  });
});

describe('countdown to the next workout', () => {
  // 18:00 UTC on 10 Nov 2026 is 12:00 noon in Chicago (standard time).
  const noonChicago = Date.UTC(2026, 10, 10, 18, 0, 0);

  it('counts seconds until a start time today, in Central time', () => {
    expect(secondsUntilToday(noonChicago, '12:30')).toBe(1800);
    expect(secondsUntilToday(noonChicago, '15:00')).toBe(3 * 3600);
    expect(secondsUntilToday(noonChicago, '11:00')).toBe(-3600); // already started
  });

  it('formats it as m:ss or h:mm:ss', () => {
    expect(formatClockCountdown(125)).toBe('2:05');
    expect(formatClockCountdown(3725)).toBe('1:02:05');
    expect(formatClockCountdown(0)).toBe('0:00');
    expect(formatClockCountdown(-5)).toBe('0:00');
  });
});
