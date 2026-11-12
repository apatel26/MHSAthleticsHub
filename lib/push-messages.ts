import { addDaysYmd, formatTime, formatYmdShort, ymdInTz } from '@/lib/time';
import type { EventKey } from '@/lib/notify-prefs';

// Pure wording and rules for notifications (no network, no database), so they are easy to test.
// The same words are used for the push message and for the email version of it.

export type WorkoutChange = 'added' | 'updated' | 'removed';

export interface PushMessage {
  title: string;
  body: string;
  /** Where tapping the notification goes, e.g. "/dashboard". */
  path: string;
  /** A newer message with the same topic replaces the older one on the phone instead of piling up. */
  topic?: string;
  /** Sent at top priority and expires quickly (a "switch now" message is useless two minutes later). */
  urgent?: boolean;
  /** Lets the open page recognise the message (for example to play the alarm sound), whatever the wording. */
  kind?: string;
}

/** A message plus what it is about, so the right people (and only them) get it in the way they chose. */
export interface Notice extends PushMessage {
  event: EventKey;
  /** True when "only workouts I'm assigned to" may skip it. */
  scoped?: boolean;
}

export interface GroupLike {
  id: string;
  name: string;
  coachIds: string[];
}

export interface WorkoutLike {
  id: string;
  date: string;
  startTime: string | null;
  team: string;
  title: string;
  notes: string;
  plan: unknown;
  groups?: GroupLike[];
}

/** "Today" or "Tomorrow" when a coach would care about a change to that day right now; otherwise null. */
export function dayWord(date: string, now: Date = new Date()): 'Today' | 'Tomorrow' | null {
  const today = ymdInTz(now);
  if (date === today) return 'Today';
  if (date === addDaysYmd(today, 1)) return 'Tomorrow';
  return null;
}

/** "Today", "Tomorrow" or a short date like "Wed, Nov 18". */
export function dayLabel(date: string, now: Date = new Date()): string {
  return dayWord(date, now) ?? formatYmdShort(date);
}

export function clip(text: string, max: number): string {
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

/**
 * True when saving changed nothing the athletes or coaches would see (so no "workout changed" message is needed).
 * Who is assigned to which group is deliberately not part of this: that has its own message for the people affected.
 */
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

/** Everyone assigned to any group of this workout. */
export function involvedCoaches(w: { groups?: GroupLike[] }): string[] {
  return [...new Set((w.groups ?? []).flatMap(g => g.coachIds))];
}

/** The names of the groups this coach is in. */
export function groupsOfCoach(groups: GroupLike[] | undefined, coachId: string): string[] {
  return (groups ?? []).filter(g => g.coachIds.includes(coachId)).map(g => g.name);
}

/** The notification for one workout being added, changed or removed, or null if it is not for today or tomorrow. */
export function workoutChangeMessage(change: WorkoutChange, s: WorkoutLike, now: Date = new Date()): Notice | null {
  const when = dayWord(s.date, now);
  if (!when) return null;
  const team = clip(s.team, 40);
  const title = clip(s.title, 60);
  const at = s.startTime ? ` at ${formatTime(s.startTime)}` : '';
  const topic = `workout-${s.id}`;
  switch (change) {
    case 'added':
      return { event: 'workoutAdded', scoped: true, title: `New workout · ${team}`, body: `${when}${at}: ${title}`, path: '/dashboard', topic };
    case 'updated':
      return { event: 'workoutChanged', scoped: true, title: `Workout updated · ${team}`, body: `${when}${at}: ${title}`, path: '/dashboard', topic };
    case 'removed':
      return { event: 'workoutRemoved', scoped: true, title: `Workout removed · ${team}`, body: `${when}: ${title} is no longer scheduled`, path: '/dashboard', topic };
  }
}

function teamList(teams: string[]): string {
  const unique = [...new Set(teams.map(t => clip(t, 30)).filter(Boolean))];
  const shown = unique.slice(0, 5).join(', ');
  return unique.length > 5 ? `${shown} +${unique.length - 5} more` : shown;
}

/** One notification for a whole day of workouts copied onto the schedule; null if that day is not today or tomorrow. */
export function copiedDayMessage(date: string, teams: string[], now: Date = new Date()): Notice | null {
  const when = dayWord(date, now);
  if (!when || teams.length === 0) return null;
  const n = teams.length;
  return { event: 'dayCopied', scoped: true, title: `${n} ${n === 1 ? 'workout' : 'workouts'} added · ${when}`, body: teamList(teams), path: '/dashboard', topic: `copy-${date}` };
}

/** The morning notification listing today's workouts. */
export function morningMessage(date: string, teams: string[]): Notice {
  const n = teams.length;
  return { event: 'morning', scoped: true, title: "Today's workouts", body: `${n} ${n === 1 ? 'session' : 'sessions'}: ${teamList(teams)}`, path: '/dashboard', topic: `morning-${date}` };
}

/** Told to a coach when someone puts them in charge of a group. `items` are the workouts they were just added to. */
export function assignmentMessage(items: Array<{ date: string; team: string; startTime: string | null; groups: string[] }>, now: Date = new Date()): Notice | null {
  if (items.length === 0) return null;
  const sorted = [...items].sort((a, b) => a.date.localeCompare(b.date) || (a.startTime ?? '').localeCompare(b.startTime ?? ''));
  const line = (i: (typeof sorted)[number]) => `${dayLabel(i.date, now)}${i.startTime ? ` ${formatTime(i.startTime)}` : ''} · ${clip(i.team, 30)} (${i.groups.map(g => clip(g, 24)).join(', ')})`;
  if (sorted.length === 1) {
    return { event: 'groupAssigned', title: `You're assigned · ${clip(sorted[0].team, 40)}`, body: line(sorted[0]), path: '/dashboard/schedule' };
  }
  const shown = sorted.slice(0, 3).map(line).join('; ');
  const more = sorted.length > 3 ? ` +${sorted.length - 3} more` : '';
  return { event: 'groupAssigned', title: `You're assigned to ${sorted.length} workouts`, body: `${shown}${more}`, path: '/dashboard/schedule' };
}

/** The urgent "switch now" message for one coach. `groupNames` are the groups that coach looks after. */
export function switchGroupsMessage(team: string, groupNames: string[]): Notice {
  const mine = groupNames.length === 0 ? '' : groupNames.length === 1 ? `Your group (${clip(groupNames[0], 30)}): ` : `Your groups (${groupNames.map(g => clip(g, 20)).join(', ')}): `;
  return {
    event: 'switchGroups',
    urgent: true,
    kind: 'switch-groups',
    title: `SWITCH GROUPS NOW · ${clip(team, 40)}`,
    body: `${mine}move to your next station now.`,
    path: '/dashboard/control',
  };
}

/** The "1 minute until you switch" heads-up for one coach, so they can get their group ready. Not the switch itself. */
export function switchWarningMessage(team: string, groupNames: string[]): Notice {
  const mine = groupNames.length === 0 ? '' : groupNames.length === 1 ? `Your group (${clip(groupNames[0], 30)}): ` : `Your groups (${groupNames.map(g => clip(g, 20)).join(', ')}): `;
  return {
    event: 'switchWarning',
    urgent: true, // top priority and short-lived: a one minute warning is useless two minutes later
    kind: 'switch-warning',
    title: `1 MINUTE TO SWITCH · ${clip(team, 40)}`,
    body: mine ? `${mine}get ready to switch stations in 1 minute.` : 'Get ready to switch stations in 1 minute.',
    path: '/dashboard/control',
  };
}

export function workoutStartedMessage(team: string, title: string, tvName: string, byName: string | null): Notice {
  return {
    event: 'workoutStarted',
    title: `Workout started · ${clip(team, 40)}`,
    body: `${clip(title, 60)} is running on ${clip(tvName, 30)}${byName ? `, started by ${clip(byName, 30)}` : ''}.`,
    path: '/dashboard/control',
  };
}

export function tvStatusMessage(kind: 'connected' | 'disconnected' | 'removed', tvName: string, byName: string | null): Notice {
  const by = byName ? ` by ${clip(byName, 30)}` : '';
  const text = { connected: 'is now connected', disconnected: `was disconnected${by}`, removed: `was removed${by}` }[kind];
  return { event: 'tvStatus', title: `TV ${kind} · ${clip(tvName, 40)}`, body: `${clip(tvName, 40)} ${text}.`, path: '/dashboard/tvs' };
}

export function peopleMessage(kind: 'added' | 'deactivated' | 'reactivated' | 'removed', person: string, byName: string | null): Notice {
  const by = byName ? ` by ${clip(byName, 30)}` : '';
  const text = { added: 'was added', deactivated: 'was turned off', reactivated: 'was turned back on', removed: 'was removed' }[kind];
  return { event: 'peopleChanged', title: `Person ${kind}`, body: `${clip(person, 40)} ${text}${by}.`, path: '/dashboard/users' };
}

export function quoteMessage(kind: 'added' | 'removed', text: string, byName: string | null): Notice {
  const by = byName ? ` by ${clip(byName, 30)}` : '';
  return { event: 'quotesChanged', title: `Quote ${kind}`, body: `“${clip(text, 80)}” was ${kind}${by}.`, path: '/dashboard/messages' };
}

export function passwordMessage(kind: 'changed' | 'reset'): Notice {
  return {
    event: 'passwordChanged',
    title: kind === 'changed' ? 'Your password was changed' : 'Your password was reset',
    body: kind === 'changed' ? 'If this was not you, tell an administrator right away.' : 'An administrator reset your password. Sign in with the new one.',
    path: '/dashboard/settings',
  };
}

export const TEST_MESSAGE: PushMessage = {
  title: 'Notifications are on',
  body: 'This is a test from MHS Athletics Hub. You will get workout changes and the morning schedule here.',
  path: '/dashboard/settings',
  topic: 'push-test',
};
