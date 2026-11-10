import { addDaysYmd, formatTime, ymdInTz } from '@/lib/time';

// Pure wording and rules for push notifications (no network, no database), so they are easy to test.

export type WorkoutChange = 'added' | 'updated' | 'removed';

export interface PushMessage {
  title: string;
  body: string;
  /** Where tapping the notification goes, e.g. "/dashboard". */
  path: string;
  /** A newer message with the same topic replaces the older one on the phone instead of piling up. */
  topic?: string;
}

export interface WorkoutLike {
  id: string;
  date: string;
  startTime: string | null;
  team: string;
  title: string;
  notes: string;
  plan: unknown;
}

/** "Today" or "Tomorrow" when a coach would care about a change to that day right now; otherwise null. */
export function dayWord(date: string, now: Date = new Date()): 'Today' | 'Tomorrow' | null {
  const today = ymdInTz(now);
  if (date === today) return 'Today';
  if (date === addDaysYmd(today, 1)) return 'Tomorrow';
  return null;
}

function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
}

/** JSON with sorted keys, so two copies of the same plan compare equal whatever order their keys came in. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o).sort().map(k => `${JSON.stringify(k)}:${stable(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** True when saving changed nothing a coach would see (so no notification is needed). */
export function sameWorkout(a: WorkoutLike, b: WorkoutLike): boolean {
  return (
    a.date === b.date &&
    (a.startTime ?? '') === (b.startTime ?? '') &&
    a.team.trim() === b.team.trim() &&
    a.title.trim() === b.title.trim() &&
    a.notes.trim() === b.notes.trim() &&
    stable(a.plan) === stable(b.plan)
  );
}

/** The notification for one workout being added, changed or removed, or null if it is not for today or tomorrow. */
export function workoutChangeMessage(change: WorkoutChange, s: WorkoutLike, now: Date = new Date()): PushMessage | null {
  const when = dayWord(s.date, now);
  if (!when) return null;
  const team = clip(s.team, 40);
  const title = clip(s.title, 60);
  const at = s.startTime ? ` at ${formatTime(s.startTime)}` : '';
  const topic = `workout-${s.id}`;
  switch (change) {
    case 'added':
      return { title: `New workout · ${team}`, body: `${when}${at}: ${title}`, path: '/dashboard', topic };
    case 'updated':
      return { title: `Workout updated · ${team}`, body: `${when}${at}: ${title}`, path: '/dashboard', topic };
    case 'removed':
      return { title: `Workout removed · ${team}`, body: `${when}: ${title} is no longer scheduled`, path: '/dashboard', topic };
  }
}

function teamList(teams: string[]): string {
  const unique = [...new Set(teams.map(t => clip(t, 30)).filter(Boolean))];
  const shown = unique.slice(0, 5).join(', ');
  return unique.length > 5 ? `${shown} +${unique.length - 5} more` : shown;
}

/** One notification for a whole day of workouts copied onto the schedule; null if that day is not today or tomorrow. */
export function copiedDayMessage(date: string, teams: string[], now: Date = new Date()): PushMessage | null {
  const when = dayWord(date, now);
  if (!when || teams.length === 0) return null;
  const n = teams.length;
  return { title: `${n} ${n === 1 ? 'workout' : 'workouts'} added · ${when}`, body: teamList(teams), path: '/dashboard', topic: `copy-${date}` };
}

/** The morning notification listing today's workouts. */
export function morningMessage(date: string, teams: string[]): PushMessage {
  const n = teams.length;
  return { title: "Today's workouts", body: `${n} ${n === 1 ? 'session' : 'sessions'}: ${teamList(teams)}`, path: '/dashboard', topic: `morning-${date}` };
}

export const TEST_MESSAGE: PushMessage = {
  title: 'Notifications are on',
  body: 'This is a test from MHS Athletics Hub. You will get workout changes and the morning schedule here.',
  path: '/dashboard/settings',
  topic: 'push-test',
};
