import 'server-only';
import { pushConfig } from '@/lib/env';
import { digestEmail, emailEnabled, isRealEmail, noticeEmail, sendBatchMail } from '@/lib/email';
import { later, sendPush, type PushStatus } from '@/lib/push';
import { eventDef, wants } from '@/lib/notify-prefs';
import { listNotifyTargets, type NotifyTarget } from '@/lib/users';
import { summarize, type TeamSession } from '@/lib/team-sessions';
import { addDaysYmd, ymdInTz } from '@/lib/time';
import {
  assignmentMessage,
  copiedDayMessage,
  groupsOfCoach,
  involvedCoaches,
  morningMessage,
  passwordMessage,
  peopleMessage,
  quoteMessage,
  switchGroupsMessage,
  switchWarningMessage,
  tvStatusMessage,
  workoutChangeMessage,
  workoutStartedMessage,
  type GroupLike,
  type Notice,
  type WorkoutChange,
  type WorkoutLike,
} from '@/lib/push-messages';

/**
 * Who is told about what. Every message is a Notice about one kind of event. Each person chose, per kind of event,
 * whether they want it by push, by email, both or neither (Settings, Notifications), and may limit workout alerts to
 * workouts where they are in charge of a group. Everything here is best effort: a notification that cannot be sent never
 * fails the save or the job it belongs to, and with push and email both unconfigured every function does nothing.
 */

export interface Audience {
  /** Only these people (everyone else is skipped). */
  only?: string[];
  /** The person who made the change. They already know, so they are skipped. */
  exclude?: string | null;
  /** Coaches tied to this notice through the groups of the workout. People with "only my groups" on are skipped unless listed here. */
  involved?: string[];
}

export interface Delivery {
  push: PushStatus;
  emailed: number;
}

/** True when there is any way to send a notification at all (OneSignal keys or a Resend key). */
export function notifyEnabled(): boolean {
  return pushConfig() !== null || emailEnabled();
}

/** Who gets this notice, and how. Pure, so the rules can be tested without a database or the network. */
export function pickRecipients(targets: NotifyTarget[], notice: Notice, audience: Audience = {}): { push: string[]; email: NotifyTarget[] } {
  let list = targets.filter(t => t.id !== audience.exclude && (!audience.only || audience.only.includes(t.id)));
  if (notice.scoped) {
    const involved = new Set(audience.involved ?? []);
    list = list.filter(t => t.prefs.scope !== 'mine' || involved.has(t.id));
  }
  return {
    push: list.filter(t => wants(t.prefs, notice.event, 'push')).map(t => t.id),
    email: list.filter(t => wants(t.prefs, notice.event, 'email') && isRealEmail(t.email)),
  };
}

async function sendEmails(notice: Notice, to: NotifyTarget[]): Promise<number> {
  if (to.length === 0) return 0;
  const settingLabel = eventDef(notice.event).label;
  const result = await sendBatchMail(
    to.map(t => ({ to: t.email, ...noticeEmail({ name: t.name, title: notice.title, body: notice.body, path: notice.path, settingLabel }) })),
  );
  return result.ok ? to.length : 0;
}

/** Sends one notice now. Never throws. `targets` can be passed in when several notices go out together. */
export async function deliver(notice: Notice, audience: Audience = {}, targets?: NotifyTarget[]): Promise<Delivery> {
  const pushOn = pushConfig() !== null;
  const mailOn = emailEnabled();
  if (!pushOn && !mailOn) return { push: 'not_configured', emailed: 0 };
  try {
    const to = pickRecipients(targets ?? (await listNotifyTargets()), notice, audience);
    const [push, emailed] = await Promise.all([
      pushOn ? sendPush(to.push, notice) : Promise.resolve<PushStatus>('not_configured'),
      mailOn ? sendEmails(notice, to.email) : Promise.resolve(0),
    ]);
    return { push, emailed };
  } catch (e) {
    console.error('[notify] could not send:', e instanceof Error ? e.message : 'unknown error');
    return { push: 'failed', emailed: 0 };
  }
}

/** Sends after the response has gone out, so saving stays fast. */
export function notify(notice: Notice, audience: Audience = {}): void {
  if (!notifyEnabled()) return;
  later(() => deliver(notice, audience));
}

/**
 * Reads a workout as it was before a change, so we can tell what to announce. Skipped (null) when nothing can be sent,
 * and a failed read never blocks the save it belongs to.
 */
export async function notifySnapshot<T>(read: () => Promise<T | null>): Promise<T | null> {
  if (!notifyEnabled()) return null;
  try {
    return await read();
  } catch (e) {
    console.error('[notify] could not read the workout before the change:', e instanceof Error ? e.message : 'unknown error');
    return null;
  }
}

// ── Workouts ──────────────────────────────────────────────────────────────

/** A workout for today or tomorrow was added, changed or removed. */
export function notifyWorkout(change: WorkoutChange, workout: WorkoutLike, actorId: string | null): void {
  const notice = workoutChangeMessage(change, workout);
  if (notice) notify(notice, { exclude: actorId, involved: involvedCoaches(workout) });
}

/** A whole day of workouts was copied onto today or tomorrow: one notification, not one per team. */
export function notifyCopiedDay(date: string, workouts: Array<{ team: string; groups?: GroupLike[] }>, actorId: string | null): void {
  const notice = copiedDayMessage(date, workouts.map(w => w.team));
  if (notice) notify(notice, { exclude: actorId, involved: [...new Set(workouts.flatMap(w => involvedCoaches(w)))] });
}

// ── Groups ────────────────────────────────────────────────────────────────

interface AssignedWorkout {
  date: string;
  team: string;
  startTime: string | null;
  groups?: GroupLike[];
}

/** Who was newly put in charge of a group, and which groups: people in `after` who were not in the same group in `before`. */
export function newAssignments(before: AssignedWorkout | null, after: AssignedWorkout): Map<string, string[]> {
  const had = new Set((before?.groups ?? []).flatMap(g => g.coachIds.map(c => `${g.id}:${c}`)));
  const out = new Map<string, string[]>();
  for (const g of after.groups ?? []) {
    for (const c of g.coachIds) if (!had.has(`${g.id}:${c}`)) out.set(c, [...(out.get(c) ?? []), g.name]);
  }
  return out;
}

/** Tells each coach who was just added to a group (one message per coach, even if it is several workouts). */
export function notifyAssignments(changes: Array<{ before: AssignedWorkout | null; after: AssignedWorkout }>, actorId: string | null): void {
  if (!notifyEnabled()) return;
  const today = ymdInTz();
  const horizon = addDaysYmd(today, 14);
  const perCoach = new Map<string, Array<{ date: string; team: string; startTime: string | null; groups: string[] }>>();
  for (const { before, after } of changes) {
    if (after.date < today || after.date > horizon) continue; // nothing to do about the past or the far future yet
    for (const [coach, names] of newAssignments(before, after)) {
      if (coach === actorId) continue;
      perCoach.set(coach, [...(perCoach.get(coach) ?? []), { date: after.date, team: after.team, startTime: after.startTime, groups: names }]);
    }
  }
  if (perCoach.size === 0) return;
  later(async () => {
    const targets = await listNotifyTargets();
    for (const [coach, items] of perCoach) {
      const notice = assignmentMessage(items);
      if (notice) await deliver(notice, { only: [coach] }, targets);
    }
  });
}

export interface SwitchPlan {
  /** Everyone in charge of one of the workout's groups. */
  assigned: number;
  /** How many of them will actually be messaged (the rest turned this alert off). */
  recipients: number;
  /** One message per distinct set of groups, so each coach is told about their own group(s). */
  batches: Array<{ ids: string[]; notice: Notice }>;
}

/**
 * Works out who to alert for "Switch groups" (`'now'`) or for the "1 minute warning" before it (`'warning'`), without sending
 * anything. Both go to exactly the same people: the coaches in charge of this workout's groups who have that alert turned on.
 */
export function planSwitch(session: { team: string; groups: GroupLike[] }, targets: NotifyTarget[], kind: 'now' | 'warning' = 'now'): SwitchPlan {
  const event = kind === 'warning' ? 'switchWarning' : 'switchGroups';
  const message = kind === 'warning' ? switchWarningMessage : switchGroupsMessage;
  const assigned = involvedCoaches(session);
  const eligible = targets.filter(t => assigned.includes(t.id) && wants(t.prefs, event, 'push'));
  const byGroups = new Map<string, string[]>();
  for (const t of eligible) {
    const key = groupsOfCoach(session.groups, t.id).join('\u0000');
    byGroups.set(key, [...(byGroups.get(key) ?? []), t.id]);
  }
  return {
    assigned: assigned.length,
    recipients: eligible.length,
    batches: [...byGroups].map(([key, ids]) => ({ ids, notice: message(session.team, key ? key.split('\u0000') : []) })),
  };
}

export async function sendSwitch(plan: SwitchPlan): Promise<PushStatus> {
  const results: PushStatus[] = [];
  for (const b of plan.batches) results.push(await sendPush(b.ids, b.notice));
  return combine(results);
}

// ── TVs, people, quotes, passwords ────────────────────────────────────────

type Person = { id: string; fullName: string } | null;

export function notifyStarted(team: string, title: string, tvName: string, by: Person): void {
  notify(workoutStartedMessage(team, title, tvName, by?.fullName ?? null), { exclude: by?.id ?? null });
}

export function notifyTv(kind: 'connected' | 'disconnected' | 'removed', tvName: string, by: Person): void {
  notify(tvStatusMessage(kind, tvName, by?.fullName ?? null), { exclude: by?.id ?? null });
}

export function notifyPeople(kind: 'added' | 'deactivated' | 'reactivated' | 'removed', person: string, by: Person): void {
  notify(peopleMessage(kind, person, by?.fullName ?? null), { exclude: by?.id ?? null });
}

export function notifyQuote(kind: 'added' | 'removed', text: string, by: Person): void {
  notify(quoteMessage(kind, text, by?.fullName ?? null), { exclude: by?.id ?? null });
}

/** A security notice to the person whose password changed (the person is never skipped, even if they did it themselves). */
export function notifyPassword(kind: 'changed' | 'reset', userId: string): void {
  notify(passwordMessage(kind), { only: [userId] });
}

// ── The morning schedule ──────────────────────────────────────────────────

/** The workouts this person should hear about: everything, or only those where they are in charge of a group. */
export function sessionsFor(target: NotifyTarget, sessions: TeamSession[]): TeamSession[] {
  return target.prefs.scope === 'mine' ? sessions.filter(s => involvedCoaches(s).includes(target.id)) : sessions;
}

/** The morning email for everyone who wants it and has something to hear about. */
export function morningEmails(date: string, sessions: TeamSession[], targets: NotifyTarget[]) {
  return targets
    .filter(t => wants(t.prefs, 'morning', 'email') && isRealEmail(t.email))
    .flatMap(t => {
      const mine = sessionsFor(t, sessions);
      return mine.length === 0 ? [] : [{ to: t.email, ...digestEmail({ name: t.name, date, sessions: mine.map(summarize) }) }];
    });
}

/** Best result of several sends: if anything was delivered, it was sent. */
export function combine(results: PushStatus[]): PushStatus {
  if (results.length === 0) return 'no_recipients';
  for (const wanted of ['sent', 'failed', 'no_device', 'no_recipients'] as const) if (results.includes(wanted)) return wanted;
  return 'not_configured';
}

/** The morning push. People who see everything share one message; people who chose "only my groups" each get their own. */
export async function sendMorningPush(date: string, sessions: TeamSession[], targets: NotifyTarget[]): Promise<PushStatus> {
  if (!pushConfig()) return 'not_configured';
  try {
    const wantPush = targets.filter(t => wants(t.prefs, 'morning', 'push'));
    const results: PushStatus[] = [];
    const everything = wantPush.filter(t => t.prefs.scope === 'all').map(t => t.id);
    if (everything.length > 0 && sessions.length > 0) results.push(await sendPush(everything, morningMessage(date, sessions.map(s => s.team))));
    for (const t of wantPush.filter(t => t.prefs.scope === 'mine')) {
      const mine = sessionsFor(t, sessions);
      if (mine.length > 0) results.push(await sendPush([t.id], morningMessage(date, mine.map(s => s.team))));
    }
    return combine(results);
  } catch (e) {
    console.error('[notify] morning notification failed:', e instanceof Error ? e.message : 'unknown error');
    return 'failed';
  }
}
