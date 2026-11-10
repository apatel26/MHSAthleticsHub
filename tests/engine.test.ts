import { describe, expect, it } from 'vitest';
import {
  applyCommand, beepsBetween, expandPlan, formatCountdown, formatElapsed, IDLE_STATE, resolve, totalSeconds,
  type PlanNode, type TimerState,
} from '@/lib/timer/engine';
import { planSchema, commandSchema } from '@/lib/timer/schema';

const block = (id: string, seconds: number, extra: Record<string, unknown> = {}): PlanNode =>
  ({ type: 'block', id, label: id, kind: 'work', seconds, ...extra }) as PlanNode;

// prep 10s, then 3 x (work 40s + rest 20s)
const plan: PlanNode[] = [
  block('prep', 10, { kind: 'prep' }),
  { type: 'group', id: 'g', label: 'Round', repeat: 3, children: [block('work', 40), block('rest', 20, { kind: 'rest' })] },
];
const T0 = 1_000_000;

function started(p: PlanNode[] = plan): TimerState {
  return applyCommand(IDLE_STATE, { type: 'start', sessionId: null, title: 'T', team: 'X', steps: expandPlan(p) }, T0);
}

describe('expandPlan', () => {
  it('flattens groups and tracks rounds', () => {
    const steps = expandPlan(plan);
    expect(steps).toHaveLength(7);
    expect(steps.map(s => s.index)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(steps[0].rounds).toEqual([]);
    expect(steps[1].rounds).toEqual([{ label: 'Round', round: 1, of: 3 }]);
    expect(steps[5].rounds).toEqual([{ label: 'Round', round: 3, of: 3 }]);
    expect(totalSeconds(steps)).toBe(10 + 3 * 60);
  });

  it('does not report rounds for a group that repeats once', () => {
    const steps = expandPlan([{ type: 'group', id: 'g', repeat: 1, children: [block('a', 5)] }]);
    expect(steps[0].rounds).toEqual([]);
  });

  it('supports nested groups', () => {
    const steps = expandPlan([
      { type: 'group', id: 'o', label: 'Set', repeat: 2, children: [{ type: 'group', id: 'i', label: 'Rep', repeat: 3, children: [block('a', 5)] }] },
    ]);
    expect(steps).toHaveLength(6);
    expect(steps[4].rounds).toEqual([{ label: 'Set', round: 2, of: 2 }, { label: 'Rep', round: 2, of: 3 }]);
  });

  it('rejects nesting that is too deep and plans that are too long', () => {
    let deep: PlanNode = block('a', 5);
    for (let i = 0; i < 4; i++) deep = { type: 'group', id: `g${i}`, repeat: 2, children: [deep] };
    expect(() => expandPlan([deep])).toThrow(/nested too deeply/);
    const huge: PlanNode = { type: 'group', id: 'h', repeat: 99, children: [{ type: 'group', id: 'h2', repeat: 99, children: [block('a', 1)] }] };
    expect(() => expandPlan([huge])).toThrow(/too long/);
  });
});

describe('resolve', () => {
  it('walks through steps by server time', () => {
    const s = started();
    expect(resolve(s, T0)).toMatchObject({ index: 0, remainingMs: 10_000, done: false });
    expect(resolve(s, T0 + 5_000)).toMatchObject({ index: 0, remainingMs: 5_000 });
    // exactly at the boundary the next step has begun
    expect(resolve(s, T0 + 10_000)).toMatchObject({ index: 1, remainingMs: 40_000, elapsedMs: 0 });
    expect(resolve(s, T0 + 50_000)).toMatchObject({ index: 2, remainingMs: 20_000 });
    expect(resolve(s, T0 + 10_000 + 3 * 60_000 - 1)).toMatchObject({ index: 6, remainingMs: 1, done: false });
  });

  it('reports done at and after the end', () => {
    const s = started();
    const end = T0 + 10_000 + 180_000;
    expect(resolve(s, end)).toMatchObject({ index: 6, done: true, remainingMs: 0 });
    expect(resolve(s, end + 999_999)).toMatchObject({ done: true });
  });

  it('is null when idle', () => {
    expect(resolve(IDLE_STATE, T0)).toBeNull();
  });

  it('counts up on an untimed step and waits for a coach', () => {
    const s = started([block('lift', 0, { manual: true }), block('rest', 30)]);
    expect(resolve(s, T0 + 90_000)).toMatchObject({ index: 0, remainingMs: null, elapsedMs: 90_000, done: false });
    const n = applyCommand(s, { type: 'next' }, T0 + 90_000);
    expect(resolve(n, T0 + 95_000)).toMatchObject({ index: 1, remainingMs: 25_000 });
  });
});

describe('commands', () => {
  it('pauses and resumes without losing time', () => {
    let s = started();
    s = applyCommand(s, { type: 'pause' }, T0 + 5_000);
    expect(s.status).toBe('paused');
    expect(resolve(s, T0 + 999_000)).toMatchObject({ index: 0, remainingMs: 5_000 }); // frozen
    s = applyCommand(s, { type: 'resume' }, T0 + 65_000); // paused for 60s
    expect(s.status).toBe('running');
    expect(resolve(s, T0 + 65_000)).toMatchObject({ index: 0, remainingMs: 5_000 });
    expect(resolve(s, T0 + 70_000)).toMatchObject({ index: 1, remainingMs: 40_000 });
  });

  it('pause freezes on the correct step after auto-advancing', () => {
    let s = started();
    s = applyCommand(s, { type: 'pause' }, T0 + 20_000); // 10s into step 1
    expect(s.stepIndex).toBe(1);
    expect(resolve(s, T0 + 50_000)).toMatchObject({ index: 1, remainingMs: 30_000 });
  });

  it('ignores pause when not running and resume when not paused', () => {
    const s = started();
    expect(applyCommand(s, { type: 'resume' }, T0 + 1)).toBe(s);
    const p = applyCommand(s, { type: 'pause' }, T0 + 1);
    expect(applyCommand(p, { type: 'pause' }, T0 + 2)).toBe(p);
  });

  it('next skips ahead, and finishes after the last step', () => {
    let s = started();
    s = applyCommand(s, { type: 'next' }, T0 + 2_000);
    expect(resolve(s, T0 + 2_000)).toMatchObject({ index: 1, remainingMs: 40_000 });
    for (let i = 0; i < 6; i++) s = applyCommand(s, { type: 'next' }, T0 + 3_000);
    expect(s.status).toBe('done');
    expect(resolve(s, T0 + 4_000)).toMatchObject({ done: true });
  });

  it('prev restarts the step after 3s, goes back before that', () => {
    let s = started();
    s = applyCommand(s, { type: 'next' }, T0 + 1_000); // on step 1
    const early = applyCommand(s, { type: 'prev' }, T0 + 2_000); // 1s in -> back to step 0
    expect(resolve(early, T0 + 2_000)).toMatchObject({ index: 0 });
    const late = applyCommand(s, { type: 'prev' }, T0 + 20_000); // 19s in -> restart step 1
    expect(resolve(late, T0 + 20_000)).toMatchObject({ index: 1, remainingMs: 40_000 });
    const first = applyCommand(started(), { type: 'prev' }, T0 + 1_000);
    expect(resolve(first, T0 + 1_000)).toMatchObject({ index: 0 });
  });

  it('keeps a paused timer paused when skipping', () => {
    let s = started();
    s = applyCommand(s, { type: 'pause' }, T0 + 2_000);
    s = applyCommand(s, { type: 'next' }, T0 + 3_000);
    expect(s.status).toBe('paused');
    expect(resolve(s, T0 + 600_000)).toMatchObject({ index: 1, remainingMs: 40_000 });
  });

  it('add lengthens a step beyond its planned length and can shorten it', () => {
    let s = started();
    // 6s left on a 10s step; +30s -> 36s left (more than the original 10s)
    const plus = applyCommand(s, { type: 'add', seconds: 30 }, T0 + 4_000);
    expect(resolve(plus, T0 + 4_000)).toMatchObject({ index: 0, remainingMs: 36_000, elapsedMs: 0 });
    // the extension counts down normally and then the next step begins
    expect(resolve(plus, T0 + 10_000)).toMatchObject({ index: 0, remainingMs: 30_000 });
    expect(resolve(plus, T0 + 40_000)).toMatchObject({ index: 1, remainingMs: 40_000 });
    // the extension is clamped to +/- 1 hour
    const huge = applyCommand(s, { type: 'add', seconds: 99_999 }, T0 + 4_000);
    expect(resolve(huge, T0 + 4_000)?.remainingMs).toBe(3_606_000);
    // -5s -> 1s left
    s = applyCommand(s, { type: 'add', seconds: -5 }, T0 + 4_000);
    expect(resolve(s, T0 + 4_000)).toMatchObject({ remainingMs: 1_000 });
  });

  it('add while paused extends the frozen step', () => {
    let s = started();
    s = applyCommand(s, { type: 'pause' }, T0 + 4_000); // 6s left
    s = applyCommand(s, { type: 'add', seconds: 15 }, T0 + 5_000);
    expect(resolve(s, T0 + 99_000)).toMatchObject({ index: 0, remainingMs: 21_000 });
  });

  it('restart returns to the first step; stop clears everything', () => {
    let s = started();
    s = applyCommand(s, { type: 'next' }, T0 + 1_000);
    s = applyCommand(s, { type: 'restart' }, T0 + 2_000);
    expect(resolve(s, T0 + 2_000)).toMatchObject({ index: 0, remainingMs: 10_000 });
    const stopped = applyCommand(s, { type: 'stop' }, T0 + 3_000);
    expect(stopped).toMatchObject({ status: 'idle', steps: [] });
    expect(stopped.version).toBeGreaterThan(s.version);
  });

  it('refuses to start an empty plan and bumps version on every change', () => {
    expect(() => applyCommand(IDLE_STATE, { type: 'start', sessionId: null, title: '', team: '', steps: [] }, T0)).toThrow();
    const a = started();
    const b = applyCommand(a, { type: 'pause' }, T0 + 1);
    expect(b.version).toBe(a.version + 1);
  });
});

describe('beepsBetween', () => {
  const step = expandPlan([block('w', 30)])[0];
  it('beeps once at 10 seconds', () => {
    expect(beepsBetween(step, 10_300, 9_900)).toEqual(['ten']);
    expect(beepsBetween(step, 9_900, 9_500)).toEqual([]);
  });
  it('ticks on each of the last 5 seconds', () => {
    expect(beepsBetween(step, 5_100, 4_900)).toEqual(['tick']);
    expect(beepsBetween(step, 2_100, 1_900)).toEqual(['tick']);
    expect(beepsBetween(step, 1_100, 999)).toEqual(['tick']);
  });
  it('does not beep outside those moments or when time stands still', () => {
    expect(beepsBetween(step, 20_000, 19_900)).toEqual([]);
    expect(beepsBetween(step, 4_000, 4_000)).toEqual([]);
  });
  it('skips thresholds that would fire the instant a short step begins', () => {
    const short = expandPlan([block('s', 5)])[0];
    expect(beepsBetween(short, 5_000, 4_900)).toEqual([]); // 5s threshold == step length
    expect(beepsBetween(short, 4_100, 3_900)).toEqual(['tick']);
    const ten = expandPlan([block('t', 10)])[0];
    expect(beepsBetween(ten, 10_000, 9_900)).toEqual([]);
  });
  it('never beeps on an untimed step', () => {
    const manual = expandPlan([block('m', 0, { manual: true })])[0];
    expect(beepsBetween(manual, 10_100, 9_900)).toEqual([]);
  });
});

describe('formatting', () => {
  it('rounds the countdown up so it hits 0:00 only at the end', () => {
    expect(formatCountdown(83_000)).toBe('1:23');
    expect(formatCountdown(500)).toBe('0:01');
    expect(formatCountdown(0)).toBe('0:00');
    expect(formatCountdown(-5)).toBe('0:00');
  });
  it('floors the count-up', () => {
    expect(formatElapsed(999)).toBe('0:00');
    expect(formatElapsed(61_000)).toBe('1:01');
  });
});

describe('plan validation', () => {
  it('accepts a valid plan', () => {
    expect(planSchema.safeParse(plan).success).toBe(true);
  });
  it('rejects empty plans, zero-second timed blocks and unknown keys', () => {
    expect(planSchema.safeParse([]).success).toBe(false);
    expect(planSchema.safeParse([block('a', 0)]).success).toBe(false);
    expect(planSchema.safeParse([{ ...block('a', 5), evil: true }]).success).toBe(false);
    expect(planSchema.safeParse([block('a', 0, { manual: true })]).success).toBe(true);
  });
  it('rejects too-deep nesting', () => {
    let deep: PlanNode = block('a', 5);
    for (let i = 0; i < 4; i++) deep = { type: 'group', id: `g${i}`, repeat: 2, children: [deep] };
    expect(planSchema.safeParse([deep]).success).toBe(false);
  });
  it('only accepts known client commands and rejects client-supplied steps', () => {
    expect(commandSchema.safeParse({ type: 'pause' }).success).toBe(true);
    expect(commandSchema.safeParse({ type: 'add', seconds: 30 }).success).toBe(true);
    expect(commandSchema.safeParse({ type: 'add', seconds: 99999 }).success).toBe(false);
    expect(commandSchema.safeParse({ type: 'start', sessionId: 'not-a-uuid' }).success).toBe(false);
    expect(commandSchema.safeParse({ type: 'start', sessionId: '123e4567-e89b-42d3-a456-426614174000', steps: [] }).success).toBe(false);
    expect(commandSchema.safeParse({ type: 'drop-table' }).success).toBe(false);
  });
});
