import { describe, expect, it, vi } from 'vitest';
import { EVENTS, EVENT_KEYS, EVENT_SECTIONS, defaultPrefs, eventDef, overrides, presetPrefs, resolvePrefs, wants } from '@/lib/notify-prefs';
import { prefsInputSchema } from '@/lib/notify-prefs-schema';
import { encryptJson } from '@/lib/crypto';
import { getNotifyPrefs, USER_AAD, type UserRow } from '@/lib/users';

describe('the list of things people can choose to be told about', () => {
  it('has plenty of options, each with a name, a hint and a section', () => {
    expect(EVENTS.length).toBeGreaterThanOrEqual(10);
    expect(new Set(EVENTS.map(e => e.key)).size).toBe(EVENTS.length);
    expect([...EVENT_KEYS].sort()).toEqual(EVENTS.map(e => e.key).sort());
    for (const e of EVENTS) {
      expect(e.label.length).toBeGreaterThan(5);
      expect(e.hint.length).toBeGreaterThan(5);
      expect(e.channels.length).toBeGreaterThan(0);
    }
    expect(EVENT_SECTIONS.length).toBeGreaterThanOrEqual(4);
  });

  it("covers workouts, groups, TVs, people, quotes and the person's own password", () => {
    for (const key of ['workoutAdded', 'workoutChanged', 'workoutRemoved', 'dayCopied', 'morning', 'groupAssigned', 'switchGroups', 'switchWarning', 'workoutStarted', 'tvStatus', 'peopleChanged', 'quotesChanged', 'passwordChanged'] as const) {
      expect(EVENT_KEYS).toContain(key);
    }
  });

  it('makes the urgent switch alert push only, and on by default', () => {
    expect(eventDef('switchGroups').channels).toEqual(['push']);
    expect(defaultPrefs().events.switchGroups).toEqual({ push: true, email: false });
  });

  it('makes the 1-minute switch warning push only, on by default, and its own switch next to Switch groups', () => {
    expect(eventDef('switchWarning').channels).toEqual(['push']);
    expect(eventDef('switchWarning').section).toBe(eventDef('switchGroups').section);
    expect(defaultPrefs().events.switchWarning).toEqual({ push: true, email: false });
    const p = defaultPrefs();
    p.events.switchWarning.push = false;
    expect(wants(p, 'switchGroups', 'push')).toBe(true); // turning the warning off keeps the switch alarm
    expect(resolvePrefs(overrides(p)).events.switchWarning).toEqual({ push: false, email: false });
  });

  it('keeps the chatty admin events off until someone asks for them, and the useful ones on', () => {
    const d = defaultPrefs().events;
    expect(d.workoutAdded).toEqual({ push: true, email: false });
    expect(d.morning).toEqual({ push: true, email: true });
    expect(d.passwordChanged).toEqual({ push: true, email: true });
    for (const k of ['workoutStarted', 'tvStatus', 'peopleChanged', 'quotesChanged'] as const) expect(d[k]).toEqual({ push: false, email: false });
  });
});

describe('resolving what somebody chose', () => {
  it('gives the defaults when nothing was stored', () => {
    expect(resolvePrefs(null)).toEqual(defaultPrefs());
    expect(resolvePrefs(undefined)).toEqual(defaultPrefs());
    expect(resolvePrefs('junk')).toEqual(defaultPrefs());
    expect(resolvePrefs({})).toEqual(defaultPrefs());
  });

  it('stores only what was changed, so a default changed later still applies to everything untouched', () => {
    expect(overrides(defaultPrefs())).toEqual({ scope: 'all', events: {} });
    const p = defaultPrefs();
    p.events.workoutAdded.push = false;
    p.events.quotesChanged.email = true;
    p.scope = 'mine';
    expect(overrides(p)).toEqual({ scope: 'mine', events: { workoutAdded: { push: false }, quotesChanged: { email: true } } });
  });

  it('survives a save and load unchanged', () => {
    const p = presetPrefs('everything', 'mine');
    p.events.peopleChanged.push = false;
    expect(resolvePrefs(overrides(p))).toEqual(p);
  });

  it('ignores junk: unknown events, wrong types, and a channel that does not exist', () => {
    const r = resolvePrefs({
      scope: 'sideways',
      events: { notAnEvent: { push: true }, workoutAdded: { push: 'yes', email: true }, switchGroups: { email: true, push: false } },
    });
    expect(r.scope).toBe('all');
    expect(r.events.workoutAdded).toEqual({ push: true, email: true }); // "yes" is not a boolean, so push keeps its default
    expect(r.events.switchGroups).toEqual({ push: false, email: false }); // there is no email for the alarm
    expect('notAnEvent' in r.events).toBe(false);
  });

  it('answers "does this person want it" per event and per channel', () => {
    const p = defaultPrefs();
    p.events.morning.email = false;
    expect(wants(p, 'morning', 'email')).toBe(false);
    expect(wants(p, 'morning', 'push')).toBe(true);
  });
});

describe('one-tap presets', () => {
  it('"everything" turns on every channel that exists, "nothing" turns off all of them', () => {
    const all = presetPrefs('everything', 'all');
    const none = presetPrefs('nothing', 'all');
    for (const e of EVENTS) {
      expect(all.events[e.key].push).toBe(e.channels.includes('push'));
      expect(all.events[e.key].email).toBe(e.channels.includes('email'));
      expect(none.events[e.key]).toEqual({ push: false, email: false });
    }
  });

  it('"essentials" is the morning schedule, the group messages and the security notice, one message each', () => {
    const e = presetPrefs('essentials', 'all').events;
    expect(e.morning).toEqual({ push: true, email: true });
    expect(e.switchGroups).toEqual({ push: true, email: false });
    expect(e.switchWarning).toEqual({ push: true, email: false });
    expect(e.groupAssigned).toEqual({ push: true, email: false });
    expect(e.passwordChanged).toEqual({ push: true, email: true });
    expect(e.workoutAdded).toEqual({ push: false, email: false });
    expect(e.quotesChanged).toEqual({ push: false, email: false });
  });

  it('keeps the "only my groups" choice', () => {
    expect(presetPrefs('essentials', 'mine').scope).toBe('mine');
  });
});

describe('what the Settings page may send', () => {
  it('accepts a normal set of choices, with or without every event', () => {
    expect(prefsInputSchema.safeParse({ scope: 'all', events: {} }).success).toBe(true);
    expect(prefsInputSchema.safeParse({ scope: 'mine', events: { morning: { push: false }, workoutAdded: { email: true, push: true } } }).success).toBe(true);
  });

  it('rejects anything unexpected', () => {
    expect(prefsInputSchema.safeParse({ scope: 'everyone', events: {} }).success).toBe(false);
    expect(prefsInputSchema.safeParse({ scope: 'all', events: { notAnEvent: { push: true } } }).success).toBe(false);
    expect(prefsInputSchema.safeParse({ scope: 'all', events: { morning: { sms: true } } }).success).toBe(false);
    expect(prefsInputSchema.safeParse({ scope: 'all', events: { morning: { push: 'yes' } } }).success).toBe(false);
    expect(prefsInputSchema.safeParse({ scope: 'all', events: {}, extra: 1 }).success).toBe(false);
    expect(prefsInputSchema.safeParse({ events: {} }).success).toBe(false);
  });
});

describe("reading a person's stored choices", () => {
  const base = { id: 'u1', digest_enabled: true } as UserRow;

  it('works for an account that never changed anything, or on a database not yet upgraded', () => {
    expect(getNotifyPrefs({ ...base })).toEqual(defaultPrefs());
    expect(getNotifyPrefs({ ...base, notify_prefs_enc: null })).toEqual(defaultPrefs());
  });

  it('reads encrypted choices', () => {
    const enc = encryptJson({ scope: 'mine', events: { workoutAdded: { push: false } } }, USER_AAD.prefs);
    const p = getNotifyPrefs({ ...base, notify_prefs_enc: enc });
    expect(p.scope).toBe('mine');
    expect(p.events.workoutAdded.push).toBe(false);
  });

  it('makes the old "daily email" switch the one truth for the morning email', () => {
    expect(getNotifyPrefs({ ...base, digest_enabled: false }).events.morning.email).toBe(false);
    expect(getNotifyPrefs({ ...base, digest_enabled: true }).events.morning.email).toBe(true);
    // even if the stored list somehow says otherwise
    const enc = encryptJson({ scope: 'all', events: { morning: { email: false } } }, USER_AAD.prefs);
    expect(getNotifyPrefs({ ...base, digest_enabled: true, notify_prefs_enc: enc }).events.morning.email).toBe(true);
  });

  it('falls back to the defaults, instead of failing, if the stored value cannot be read', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(getNotifyPrefs({ ...base, notify_prefs_enc: 'not-valid-ciphertext' })).toEqual(defaultPrefs());
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});
