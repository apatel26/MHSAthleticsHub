// Isomorphic (no server-only imports): the server uses it to decide who gets what, and the Settings page uses it to draw the list.
// Keep it free of zod: the browser must not load it (see lib/notify-prefs-schema.ts for the server-side validation).

export type Channel = 'push' | 'email';

export const EVENT_KEYS = [
  'workoutAdded',
  'workoutChanged',
  'workoutRemoved',
  'dayCopied',
  'morning',
  'groupAssigned',
  'switchGroups',
  'switchWarning',
  'workoutStarted',
  'tvStatus',
  'peopleChanged',
  'quotesChanged',
  'passwordChanged',
] as const;
export type EventKey = (typeof EVENT_KEYS)[number];

export interface EventDef {
  key: EventKey;
  section: string;
  label: string;
  hint: string;
  /** Which channels exist for this event. The "switch groups" alarm is push only (an email would arrive too late to matter). */
  channels: Channel[];
  /** What a person gets until they change it. */
  defaults: { push: boolean; email: boolean };
  /** "Only workouts I'm assigned to" can narrow this one down. */
  scoped?: boolean;
}

export const EVENTS: EventDef[] = [
  // ── Workouts ──
  { key: 'workoutAdded', section: 'Workouts', label: 'A workout is added', hint: 'For today or tomorrow.', channels: ['push', 'email'], defaults: { push: true, email: false }, scoped: true },
  { key: 'workoutChanged', section: 'Workouts', label: 'A workout is changed or moved', hint: 'For today or tomorrow. Saving without changing anything sends nothing.', channels: ['push', 'email'], defaults: { push: true, email: false }, scoped: true },
  { key: 'workoutRemoved', section: 'Workouts', label: 'A workout is removed', hint: 'Including one moved away from today or tomorrow.', channels: ['push', 'email'], defaults: { push: true, email: false }, scoped: true },
  { key: 'dayCopied', section: 'Workouts', label: 'A whole day is copied onto today or tomorrow', hint: 'One message for the whole day, not one per team.', channels: ['push', 'email'], defaults: { push: true, email: false }, scoped: true },
  { key: 'morning', section: 'Workouts', label: 'The morning schedule', hint: "Sent every morning with the day's workouts (only on days that have workouts).", channels: ['push', 'email'], defaults: { push: true, email: true }, scoped: true },
  // ── Groups ──
  { key: 'groupAssigned', section: 'Groups', label: "I'm put in charge of a group", hint: 'When someone adds you to a group on a workout.', channels: ['push', 'email'], defaults: { push: true, email: false } },
  { key: 'switchWarning', section: 'Groups', label: '1-minute switch warning', hint: "Sent when a coach presses 1 minute warning on the Remote, only to the coaches of that workout's groups, so they can get their group ready.", channels: ['push'], defaults: { push: true, email: false } },
  { key: 'switchGroups', section: 'Groups', label: 'Switch groups alert', hint: "Urgent. Sent when a coach presses Switch groups on the Remote, only to the coaches of that workout's groups.", channels: ['push'], defaults: { push: true, email: false } },
  // ── TVs and timer ──
  { key: 'workoutStarted', section: 'TVs and timer', label: 'A workout is started on a TV', hint: 'Who started which workout, and on which TV.', channels: ['push', 'email'], defaults: { push: false, email: false } },
  { key: 'tvStatus', section: 'TVs and timer', label: 'A TV is connected, disconnected or removed', hint: 'Handy to know when a screen goes away.', channels: ['push', 'email'], defaults: { push: false, email: false } },
  // ── People and quotes ──
  { key: 'peopleChanged', section: 'People and quotes', label: 'A person is added, turned off, turned back on or removed', hint: 'Everyone here is an admin, so you may want to know.', channels: ['push', 'email'], defaults: { push: false, email: false } },
  { key: 'quotesChanged', section: 'People and quotes', label: 'A quote or message is added or removed', hint: 'What shows on the gym TVs.', channels: ['push', 'email'], defaults: { push: false, email: false } },
  // ── My account ──
  { key: 'passwordChanged', section: 'My account', label: 'My password is changed or reset', hint: "A security notice. If you didn't do it, tell an administrator.", channels: ['push', 'email'], defaults: { push: true, email: true } },
];

export const EVENT_SECTIONS: string[] = [...new Set(EVENTS.map(e => e.section))];
const BY_KEY = new Map<EventKey, EventDef>(EVENTS.map(e => [e.key, e]));
export const eventDef = (key: EventKey): EventDef => BY_KEY.get(key)!;

export type Scope = 'all' | 'mine';

export interface ResolvedPrefs {
  /** 'mine' = workout alerts only for workouts where this person is assigned to a group. */
  scope: Scope;
  events: Record<EventKey, { push: boolean; email: boolean }>;
}

export function defaultPrefs(): ResolvedPrefs {
  return {
    scope: 'all',
    events: Object.fromEntries(EVENTS.map(e => [e.key, { push: e.channels.includes('push') && e.defaults.push, email: e.channels.includes('email') && e.defaults.email }])) as ResolvedPrefs['events'],
  };
}

/**
 * Turns whatever was stored (possibly nothing, possibly from an older version) into a complete set of choices.
 * Only what the person changed is stored, so a default changed later still applies to everything they never touched.
 * A channel that does not exist for an event is always off.
 */
export function resolvePrefs(stored: unknown): ResolvedPrefs {
  const out = defaultPrefs();
  if (!stored || typeof stored !== 'object') return out;
  const s = stored as { scope?: unknown; events?: unknown };
  if (s.scope === 'mine' || s.scope === 'all') out.scope = s.scope;
  if (s.events && typeof s.events === 'object') {
    for (const e of EVENTS) {
      const mine = (s.events as Record<string, unknown>)[e.key];
      if (!mine || typeof mine !== 'object') continue;
      const { push, email } = mine as { push?: unknown; email?: unknown };
      if (typeof push === 'boolean' && e.channels.includes('push')) out.events[e.key].push = push;
      if (typeof email === 'boolean' && e.channels.includes('email')) out.events[e.key].email = email;
    }
  }
  return out;
}

/** The smallest thing worth storing: only the choices that differ from the defaults. */
export function overrides(prefs: ResolvedPrefs): { scope: Scope; events: Partial<Record<EventKey, { push?: boolean; email?: boolean }>> } {
  const base = defaultPrefs();
  const events: Partial<Record<EventKey, { push?: boolean; email?: boolean }>> = {};
  for (const e of EVENTS) {
    const diff: { push?: boolean; email?: boolean } = {};
    if (prefs.events[e.key].push !== base.events[e.key].push) diff.push = prefs.events[e.key].push;
    if (prefs.events[e.key].email !== base.events[e.key].email) diff.email = prefs.events[e.key].email;
    if (diff.push !== undefined || diff.email !== undefined) events[e.key] = diff;
  }
  return { scope: prefs.scope, events };
}

export function wants(prefs: ResolvedPrefs, key: EventKey, channel: Channel): boolean {
  return prefs.events[key][channel];
}

/** One-tap starting points on the Settings page. */
export type Preset = 'everything' | 'essentials' | 'nothing';

export function presetPrefs(preset: Preset, scope: Scope): ResolvedPrefs {
  const essentials = new Set<EventKey>(['morning', 'groupAssigned', 'switchWarning', 'switchGroups', 'passwordChanged']);
  const events = Object.fromEntries(
    EVENTS.map(e => {
      const on = preset === 'everything' ? true : preset === 'essentials' ? essentials.has(e.key) : false;
      // "Essentials" means one message each, not two: push for everything, plus the morning email and security notice by email.
      const email = preset === 'essentials' ? e.key === 'morning' || e.key === 'passwordChanged' : on;
      return [e.key, { push: on && e.channels.includes('push'), email: email && e.channels.includes('email') }];
    }),
  ) as ResolvedPrefs['events'];
  return { scope, events };
}
