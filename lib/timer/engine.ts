/**
 * Timer engine. Pure functions only (no I/O, no clock reads), shared by the server and every screen.
 *
 * Model: a workout plan is a nested list of blocks/groups. `expandPlan` flattens it into Steps.
 * Live state stores only an anchor (which step, and when it began on the SERVER clock). Every screen
 * derives the exact position from (state, now), so phones and the TV can never drift apart, and
 * automatic advancing needs no server writes.
 */

export type BlockKind = 'prep' | 'work' | 'rest' | 'other';

/** Which side of the weight room an exercise belongs to. 'both' (shown as N/A in the editor) applies to both sides. */
export type Side = 'both' | 'left' | 'right';

export interface ExerciseItem {
  name: string;
  reps?: string;
  notes?: string;
  side: Side;
}

/**
 * Coaches name a block instead of choosing a type, so the colour on the TV is inferred from the name:
 * "Rest", "Break"... -> rest, "Get ready", "Warm up"... -> prep, everything else -> work.
 */
export function inferKind(label: string): BlockKind {
  const l = label.toLowerCase();
  if (/\b(rest|break|recover|recovery|water|transition|switch)\b/.test(l)) return 'rest';
  if (/\b(get ?ready|ready|prep|warm ?-?up|set ?up|stretch|cool ?-?down)\b/.test(l)) return 'prep';
  return 'work';
}

export interface BlockNode {
  type: 'block';
  id: string;
  label: string;
  kind: BlockKind;
  /** Length in seconds. Ignored (0) when `manual` is true. */
  seconds: number;
  /** Untimed block: counts up until a coach taps Next. */
  manual?: boolean;
  /** Several exercises can run in one block, each for a side (or both). */
  exercises?: ExerciseItem[];
  /** Older plans stored a single exercise; still read, converted on load. */
  exercise?: string;
  reps?: string;
  notes?: string;
}

export interface GroupNode {
  type: 'group';
  id: string;
  label?: string;
  repeat: number;
  children: PlanNode[];
}

export type PlanNode = BlockNode | GroupNode;

export interface RoundInfo {
  label?: string;
  round: number;
  of: number;
}

export interface Step {
  index: number;
  label: string;
  kind: BlockKind;
  seconds: number;
  manual: boolean;
  exercises: ExerciseItem[];
  notes?: string;
  /** Outermost group first. Only groups that repeat more than once appear here. */
  rounds: RoundInfo[];
}

export const MAX_STEPS = 2000;
export const MAX_DEPTH = 3;

export function expandPlan(nodes: PlanNode[]): Step[] {
  const out: Step[] = [];
  const walk = (list: PlanNode[], rounds: RoundInfo[], depth: number) => {
    for (const n of list) {
      if (n.type === 'block') {
        out.push({
          index: out.length,
          label: n.label,
          kind: n.kind,
          seconds: n.manual ? 0 : n.seconds,
          manual: !!n.manual,
          exercises: n.exercises ?? (n.exercise ? [{ name: n.exercise, reps: n.reps, side: 'both' as const }] : []),
          notes: n.notes,
          rounds,
        });
        if (out.length > MAX_STEPS) throw new Error('Plan is too long');
      } else {
        if (depth >= MAX_DEPTH) throw new Error('Groups are nested too deeply');
        if (!n.children.length) continue;
        for (let r = 1; r <= n.repeat; r++) {
          walk(n.children, n.repeat > 1 ? [...rounds, { label: n.label, round: r, of: n.repeat }] : rounds, depth + 1);
        }
      }
    }
  };
  walk(nodes, [], 0);
  return out;
}

/** Total of all timed steps, in seconds. Untimed (manual) steps are not counted. */
export function totalSeconds(steps: Step[]): number {
  return steps.reduce((sum, s) => sum + (s.manual ? 0 : s.seconds), 0);
}

export type TimerStatus = 'idle' | 'running' | 'paused' | 'done';

export interface TimerState {
  status: TimerStatus;
  /** Increments on every change; used for optimistic concurrency and cheap change detection. */
  version: number;
  sessionId: string | null;
  title: string;
  team: string;
  steps: Step[];
  stepIndex: number;
  /** Server epoch ms at which `stepIndex` began (shifted forward by pauses). */
  stepStartedAt: number;
  /** Server epoch ms when paused, else null. */
  pausedAt: number | null;
  /** Server epoch ms of the last "Switch groups" press. The TV flashes and chimes for a few seconds after it. */
  signal?: { at: number };
}

export const IDLE_STATE: TimerState = {
  status: 'idle',
  version: 0,
  sessionId: null,
  title: '',
  team: '',
  steps: [],
  stepIndex: 0,
  stepStartedAt: 0,
  pausedAt: null,
};

export interface Position {
  index: number;
  stepStartedAt: number;
  elapsedMs: number;
  /** null for untimed steps. */
  remainingMs: number | null;
  done: boolean;
}

/**
 * Server epoch ms at which the workout finished, or null while it is still going (or idle). A finished workout
 * stays on screen for a while and then the TV returns to its idle screen, so every screen needs the same answer.
 */
export function completedAt(state: TimerState, now: number): number | null {
  const pos = resolve(state, now);
  if (!pos || !pos.done) return null;
  if (state.status === 'done') return state.stepStartedAt;
  return pos.stepStartedAt + state.steps[pos.index].seconds * 1000;
}

/** Where is the timer at server time `now`? null when idle. */
export function resolve(state: TimerState, now: number): Position | null {
  if (state.status === 'idle' || state.steps.length === 0) return null;
  const last = state.steps.length - 1;
  if (state.status === 'done') {
    return { index: last, stepStartedAt: state.stepStartedAt, elapsedMs: 0, remainingMs: 0, done: true };
  }
  const t = state.status === 'paused' && state.pausedAt !== null ? state.pausedAt : now;
  let i = Math.min(Math.max(state.stepIndex, 0), last);
  let start = state.stepStartedAt;
  for (;;) {
    const s = state.steps[i];
    if (s.manual) {
      return { index: i, stepStartedAt: start, elapsedMs: Math.max(0, t - start), remainingMs: null, done: false };
    }
    const end = start + s.seconds * 1000;
    if (t < end) {
      return { index: i, stepStartedAt: start, elapsedMs: Math.max(0, t - start), remainingMs: end - t, done: false };
    }
    if (i === last) {
      return { index: i, stepStartedAt: start, elapsedMs: s.seconds * 1000, remainingMs: 0, done: true };
    }
    start = end;
    i += 1;
  }
}

export type Command =
  | { type: 'start'; sessionId: string | null; title: string; team: string; steps: Step[] }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'next' }
  | { type: 'prev' }
  | { type: 'restart' }
  | { type: 'add'; seconds: number }
  | { type: 'switch' }
  | { type: 'stop' };

const PREV_RESTART_THRESHOLD_MS = 3000;
const MAX_ADJUST_SECONDS = 3600;

function moveTo(s: TimerState, index: number, now: number): TimerState {
  const paused = s.status === 'paused';
  return {
    ...s,
    status: paused ? 'paused' : 'running',
    stepIndex: index,
    stepStartedAt: now,
    pausedAt: paused ? now : null,
    version: s.version + 1,
  };
}

export function applyCommand(s: TimerState, cmd: Command, now: number): TimerState {
  switch (cmd.type) {
    case 'start': {
      if (cmd.steps.length === 0) throw new Error('Cannot start an empty plan');
      return {
        status: 'running',
        version: s.version + 1,
        sessionId: cmd.sessionId,
        title: cmd.title,
        team: cmd.team,
        steps: cmd.steps,
        stepIndex: 0,
        stepStartedAt: now,
        pausedAt: null,
      };
    }
    case 'stop':
      return { ...IDLE_STATE, version: s.version + 1 };

    case 'pause': {
      if (s.status !== 'running') return s;
      const pos = resolve(s, now);
      if (!pos) return s;
      // Remember when it really finished (not when someone happened to press pause), so the "complete" screen times out correctly.
      if (pos.done) return { ...s, status: 'done', stepIndex: pos.index, stepStartedAt: pos.stepStartedAt + s.steps[pos.index].seconds * 1000, version: s.version + 1 };
      return { ...s, status: 'paused', stepIndex: pos.index, stepStartedAt: pos.stepStartedAt, pausedAt: now, version: s.version + 1 };
    }
    case 'resume': {
      if (s.status !== 'paused' || s.pausedAt === null) return s;
      return { ...s, status: 'running', stepStartedAt: s.stepStartedAt + (now - s.pausedAt), pausedAt: null, version: s.version + 1 };
    }
    case 'next': {
      const pos = resolve(s, now);
      if (!pos) return s;
      const last = s.steps.length - 1;
      if (pos.done || pos.index >= last) {
        return { ...s, status: 'done', stepIndex: last, stepStartedAt: now, pausedAt: null, version: s.version + 1 };
      }
      return moveTo(s, pos.index + 1, now);
    }
    case 'prev': {
      const pos = resolve(s, now);
      if (!pos) return s;
      if (pos.done) return moveTo({ ...s, status: 'running' }, s.steps.length - 1, now);
      const target = pos.elapsedMs > PREV_RESTART_THRESHOLD_MS ? pos.index : Math.max(0, pos.index - 1);
      return moveTo(s, target, now);
    }
    case 'restart': {
      if (s.status === 'idle' || s.steps.length === 0) return s;
      return moveTo({ ...s, status: s.status === 'paused' ? 'paused' : 'running' }, 0, now);
    }
    case 'switch': {
      // "Switch groups": the timer itself does not move; only the signal changes, which makes the TV flash and chime.
      if (s.status === 'idle') return s;
      return { ...s, signal: { at: now }, version: s.version + 1 };
    }
    case 'add': {
      if (s.status !== 'running' && s.status !== 'paused') return s;
      const pos = resolve(s, now);
      if (!pos || pos.done || s.steps[pos.index].manual) return s;
      const secs = Math.max(-MAX_ADJUST_SECONDS, Math.min(MAX_ADJUST_SECONDS, Math.trunc(cmd.seconds)));
      // Adding time moves the step's start later (possibly into the future), which lengthens the step
      // beyond its planned length. Negative values shorten it. Elapsed time is clamped at 0 by resolve().
      return { ...s, stepIndex: pos.index, stepStartedAt: pos.stepStartedAt + secs * 1000, version: s.version + 1 };
    }
  }
}

export type Beep = 'ten' | 'tick';

/**
 * Beeps owed between two consecutive frames of the SAME step: one at 10 seconds left and one on each of
 * the last 5 seconds. Thresholds equal to (or beyond) the step length are skipped so a beep never fires
 * the instant a short step begins. The end-of-step tone is handled by the caller when the step changes.
 */
export function beepsBetween(step: Step, prevRemainingMs: number, remainingMs: number): Beep[] {
  if (step.manual) return [];
  const out: Beep[] = [];
  const crossed = (sec: number) => prevRemainingMs > sec * 1000 && remainingMs <= sec * 1000;
  if (step.seconds > 10 && crossed(10)) out.push('ten');
  for (const sec of [5, 4, 3, 2, 1]) {
    if (step.seconds > sec && crossed(sec)) out.push('tick');
  }
  return out;
}

/** 83000 -> "1:23"; rounds partial seconds up so the display reaches 0:00 exactly at the end. */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** Count-up display for untimed steps (floors, so it starts at 0:00). */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** 1500 -> "25 min"; 90 -> "1:30 min" style helper for summaries. */
export function formatTotal(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return s === 0 ? `${m} min` : `${m}:${String(s).padStart(2, '0')} min`;
}
