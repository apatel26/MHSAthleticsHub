import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addDaysYmd, ymdInTz } from '@/lib/time';
import {
  assignmentMessage,
  copiedDayMessage,
  dayLabel,
  dayWord,
  groupsOfCoach,
  involvedCoaches,
  morningMessage,
  passwordMessage,
  peopleMessage,
  quoteMessage,
  sameWorkout,
  switchGroupsMessage,
  switchWarningMessage,
  tvStatusMessage,
  workoutChangeMessage,
  workoutStartedMessage,
  type WorkoutLike,
} from '@/lib/push-messages';

// next/server's after() only works inside a request, so run the task right away.
vi.mock('next/server', () => ({
  after: (task: () => Promise<unknown>) => {
    void task();
  },
}));

import { pushConfig } from '@/lib/env';
import { interpret, sendPush } from '@/lib/push';

const APP_ID = '12345678-1234-1234-1234-123456789abc';
const REST_KEY = 'not-a-real-key-tests-only';

const today = ymdInTz();
const tomorrow = addDaysYmd(today, 1);

function workout(over: Partial<WorkoutLike> = {}): WorkoutLike {
  return { id: 'w1', date: today, startTime: '15:30', team: 'Football', title: 'Lower body', notes: '', plan: [{ a: 1, b: 2 }], ...over };
}

const okResponse = () => new Response(JSON.stringify({ id: 'notification-1' }), { status: 200 });

let fetchMock: ReturnType<typeof vi.fn>;
let errorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  process.env.ONESIGNAL_APP_ID = APP_ID;
  process.env.ONESIGNAL_REST_API_KEY = REST_KEY;
  delete process.env.ONESIGNAL_API_URL;
  delete process.env.VERCEL_ENV;
  fetchMock = vi.fn(async () => okResponse());
  vi.stubGlobal('fetch', fetchMock);
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  delete process.env.ONESIGNAL_APP_ID;
  delete process.env.ONESIGNAL_REST_API_KEY;
  delete process.env.ONESIGNAL_API_URL;
  delete process.env.VERCEL_ENV;
  vi.unstubAllGlobals();
  errorSpy.mockRestore();
});

const bodyOf = (call: number) => JSON.parse((fetchMock.mock.calls[call][1] as RequestInit).body as string);

describe('push settings', () => {
  it('is off until both the App ID and the REST key exist', () => {
    expect(pushConfig()).not.toBeNull();
    delete process.env.ONESIGNAL_REST_API_KEY;
    expect(pushConfig()).toBeNull();
    process.env.ONESIGNAL_REST_API_KEY = REST_KEY;
    delete process.env.ONESIGNAL_APP_ID;
    expect(pushConfig()).toBeNull();
  });

  it('rejects an App ID that is not a real one (for example a pasted placeholder)', () => {
    process.env.ONESIGNAL_APP_ID = 'PASTE-YOUR-APP-ID-HERE';
    expect(pushConfig()).toBeNull();
  });

  it('only lets tests redirect the API address outside production', () => {
    process.env.ONESIGNAL_API_URL = 'http://127.0.0.1:9999/';
    expect(pushConfig()?.apiUrl).toBe('http://127.0.0.1:9999');
    process.env.VERCEL_ENV = 'production';
    expect(pushConfig()?.apiUrl).toBe('https://api.onesignal.com');
  });
});

describe('wording', () => {
  it('only cares about today and tomorrow', () => {
    expect(dayWord(today)).toBe('Today');
    expect(dayWord(tomorrow)).toBe('Tomorrow');
    expect(dayWord(addDaysYmd(today, 2))).toBeNull();
    expect(dayWord(addDaysYmd(today, -1))).toBeNull();
    expect(workoutChangeMessage('added', workout({ date: addDaysYmd(today, 5) }))).toBeNull();
  });

  it('labels other days with a short date', () => {
    expect(dayLabel(today)).toBe('Today');
    expect(dayLabel('2026-11-18', new Date('2026-11-10T12:00:00Z'))).toBe('Wed, Nov 18');
  });

  it('words added, updated and removed differently, names the day, and says which kind of event it is', () => {
    expect(workoutChangeMessage('added', workout())).toMatchObject({ event: 'workoutAdded', title: 'New workout · Football', body: 'Today at 3:30 PM: Lower body' });
    expect(workoutChangeMessage('updated', workout({ date: tomorrow, startTime: null }))).toMatchObject({
      event: 'workoutChanged',
      title: 'Workout updated · Football',
      body: 'Tomorrow: Lower body',
    });
    expect(workoutChangeMessage('removed', workout())).toMatchObject({
      event: 'workoutRemoved',
      title: 'Workout removed · Football',
      body: 'Today: Lower body is no longer scheduled',
    });
  });

  it('lets a newer message replace an older one for the same workout', () => {
    const a = workoutChangeMessage('added', workout());
    const b = workoutChangeMessage('updated', workout());
    expect(a?.topic).toBe('workout-w1');
    expect(b?.topic).toBe(a?.topic);
  });

  it('keeps long names short enough for a notification', () => {
    const m = workoutChangeMessage('added', workout({ team: 'T'.repeat(200), title: 'x'.repeat(200) }));
    expect(m!.title.length).toBeLessThan(60);
    expect(m!.body.length).toBeLessThan(90);
  });

  it('does not count a save that changed nothing, whatever order the plan keys come in', () => {
    expect(sameWorkout(workout(), workout({ plan: [{ b: 2, a: 1 }], team: ' Football ' }))).toBe(true);
    expect(sameWorkout(workout(), workout({ title: 'Upper body' }))).toBe(false);
    expect(sameWorkout(workout(), workout({ plan: [{ a: 1, b: 3 }] }))).toBe(false);
    expect(sameWorkout(workout(), workout({ startTime: null }))).toBe(false);
    expect(sameWorkout(workout(), workout({ date: tomorrow }))).toBe(false);
  });

  it('does not call it a "workout change" when only the groups or coaches changed (they have their own message)', () => {
    const groups = [{ id: 'g1', name: 'Group A', coachIds: ['c1'] }];
    expect(sameWorkout(workout(), workout({ groups }))).toBe(true);
  });

  it('sums up a copied day in one message and the morning in another', () => {
    expect(copiedDayMessage(tomorrow, ['Football', 'Volleyball'])).toMatchObject({ event: 'dayCopied', title: '2 workouts added · Tomorrow', body: 'Football, Volleyball' });
    expect(copiedDayMessage(addDaysYmd(today, 9), ['Football'])).toBeNull();
    expect(copiedDayMessage(today, [])).toBeNull();
    expect(morningMessage(today, ['Football'])).toMatchObject({ event: 'morning', body: '1 session: Football' });
    expect(morningMessage(today, ['A', 'B', 'C', 'D', 'E', 'F', 'G']).body).toBe('7 sessions: A, B, C, D, E +2 more');
  });
});

describe('groups and coaches wording', () => {
  const groups = [
    { id: 'g1', name: 'Group A', coachIds: ['c1', 'c2'] },
    { id: 'g2', name: 'Group B', coachIds: ['c2', 'c3'] },
  ];

  it('finds everyone in charge of a group, once, and which groups each coach has', () => {
    expect(involvedCoaches({ groups }).sort()).toEqual(['c1', 'c2', 'c3']);
    expect(involvedCoaches({})).toEqual([]);
    expect(groupsOfCoach(groups, 'c2')).toEqual(['Group A', 'Group B']);
    expect(groupsOfCoach(groups, 'c1')).toEqual(['Group A']);
    expect(groupsOfCoach(groups, 'nobody')).toEqual([]);
  });

  it('makes the switch alert urgent, loud in its wording, and specific to the coach', () => {
    const one = switchGroupsMessage('Football', ['Group A']);
    expect(one).toMatchObject({ event: 'switchGroups', urgent: true, kind: 'switch-groups', path: '/dashboard/control' });
    expect(one.title).toBe('SWITCH GROUPS NOW · Football');
    expect(one.body).toBe('Your group (Group A): move to your next station now.');
    expect(switchGroupsMessage('Football', ['Group A', 'Group B']).body).toBe('Your groups (Group A, Group B): move to your next station now.');
    expect(switchGroupsMessage('Football', []).body).toBe('move to your next station now.');
    expect(one.topic).toBeUndefined(); // two presses must be two alerts, never one replacing the other
  });

  it('makes the 1 minute warning urgent, specific to the coach, and clearly not the switch itself', () => {
    const one = switchWarningMessage('Football', ['Group A']);
    expect(one).toMatchObject({ event: 'switchWarning', urgent: true, kind: 'switch-warning', path: '/dashboard/control' });
    expect(one.title).toBe('1 MINUTE TO SWITCH · Football');
    expect(one.body).toBe('Your group (Group A): get ready to switch stations in 1 minute.');
    expect(switchWarningMessage('Football', ['Group A', 'Group B']).body).toBe('Your groups (Group A, Group B): get ready to switch stations in 1 minute.');
    expect(switchWarningMessage('Football', []).body).toBe('Get ready to switch stations in 1 minute.');
    expect(one.topic).toBeUndefined();
    expect(one.kind).not.toBe(switchGroupsMessage('Football', ['Group A']).kind); // the open page plays a different cue for each
    expect(one.title).not.toMatch(/switch groups now/i);
  });

  it('tells a coach which workouts they were just put in charge of', () => {
    const one = assignmentMessage([{ date: today, team: 'Football', startTime: '15:30', groups: ['Group A'] }])!;
    expect(one).toMatchObject({ event: 'groupAssigned', title: "You're assigned · Football" });
    expect(one.body).toBe('Today 3:30 PM · Football (Group A)');
    const many = assignmentMessage([
      { date: tomorrow, team: 'Track', startTime: null, groups: ['Sprinters'] },
      { date: today, team: 'Football', startTime: null, groups: ['Group A', 'Group B'] },
    ])!;
    expect(many.title).toBe("You're assigned to 2 workouts");
    expect(many.body.startsWith('Today · Football (Group A, Group B)')).toBe(true); // earliest first
    expect(assignmentMessage([])).toBeNull();
  });
});

describe('other event wording', () => {
  it('words workout started, TV, people, quote and password notices', () => {
    expect(workoutStartedMessage('Football', 'Lower body', 'Weight Room', 'Sam Lee')).toMatchObject({
      event: 'workoutStarted',
      body: 'Lower body is running on Weight Room, started by Sam Lee.',
    });
    expect(workoutStartedMessage('Football', 'Lower body', 'Weight Room', null).body).toBe('Lower body is running on Weight Room.');
    expect(tvStatusMessage('removed', 'Weight Room', 'Sam Lee')).toMatchObject({ event: 'tvStatus', body: 'Weight Room was removed by Sam Lee.' });
    expect(tvStatusMessage('connected', 'Weight Room', null).body).toBe('Weight Room is now connected.');
    expect(peopleMessage('deactivated', 'Alex Kim', 'Sam Lee')).toMatchObject({ event: 'peopleChanged', body: 'Alex Kim was turned off by Sam Lee.' });
    expect(quoteMessage('added', 'Stay hungry', null)).toMatchObject({ event: 'quotesChanged', body: '“Stay hungry” was added.' });
    expect(passwordMessage('changed')).toMatchObject({ event: 'passwordChanged', title: 'Your password was changed' });
    expect(passwordMessage('reset').body).toMatch(/administrator reset/);
  });
});

describe('talking to OneSignal', () => {
  it('sends the right request, addressed by user id, with the key only in the header', async () => {
    const status = await sendPush(['u1', 'u2'], workoutChangeMessage('added', workout())!);
    expect(status).toBe('sent');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.onesignal.com/notifications');
    expect((init.headers as Record<string, string>).Authorization).toBe(`Key ${REST_KEY}`);
    const body = bodyOf(0);
    expect(body).toMatchObject({
      app_id: APP_ID,
      target_channel: 'push',
      include_aliases: { external_id: ['u1', 'u2'] },
      headings: { en: 'New workout · Football' },
      web_push_topic: 'workout-w1',
    });
    expect(body.url).toMatch(/\/dashboard$/);
    expect(body.priority).toBeUndefined(); // ordinary messages are not urgent
    expect(JSON.stringify(body)).not.toContain(REST_KEY);
  });

  it('sends an urgent message at top priority with a short life, no topic, and a tag the open page can recognise', async () => {
    await sendPush(['c1'], switchGroupsMessage('Football', ['Group A']));
    const body = bodyOf(0);
    expect(body.priority).toBe(10);
    expect(body.ttl).toBe(120);
    expect(body.web_push_topic).toBeUndefined();
    expect(body.data).toEqual({ kind: 'switch-groups' });
    expect(body.headings.en).toBe('SWITCH GROUPS NOW · Football');
  });

  it('does nothing, and makes no network call, when push is not set up', async () => {
    delete process.env.ONESIGNAL_REST_API_KEY;
    expect(await sendPush(['u1'], morningMessage(today, ['Football']))).toBe('not_configured');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('removes duplicates, skips empty lists and splits big lists into batches', async () => {
    expect(await sendPush([], morningMessage(today, ['A']))).toBe('no_recipients');
    expect(fetchMock).not.toHaveBeenCalled();
    const ids = Array.from({ length: 2500 }, (_, i) => `user-${i}`);
    await sendPush([...ids, ...ids], morningMessage(today, ['A']));
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(bodyOf(0).include_aliases.external_id).toHaveLength(1000);
    expect(bodyOf(2).include_aliases.external_id).toHaveLength(500);
  });

  it('understands every answer OneSignal gives', () => {
    expect(interpret(200, { id: 'abc' })).toBe('sent');
    expect(interpret(200, { id: '' })).toBe('no_device');
    expect(interpret(200, { id: '', errors: { invalid_aliases: { external_id: ['u1'] } } })).toBe('no_device');
    expect(interpret(400, { errors: ['All included players are not subscribed'] })).toBe('no_device');
    expect(interpret(400, { errors: ['app_id not found'] })).toBe('failed');
    expect(interpret(401, { errors: ['Invalid REST API key'] })).toBe('failed');
    expect(interpret(500, null)).toBe('failed');
  });

  it('reports a wrong key or a network failure without throwing or leaking the key', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ errors: ['Invalid REST API key'] }), { status: 403 }));
    expect(await sendPush(['u1'], morningMessage(today, ['A']))).toBe('failed');
    fetchMock.mockRejectedValueOnce(new Error('network down'));
    expect(await sendPush(['u1'], morningMessage(today, ['A']))).toBe('failed');
    expect(errorSpy).toHaveBeenCalled();
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(REST_KEY);
  });

  it('reports "no device" when nobody has turned notifications on', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ id: '' }), { status: 200 }));
    expect(await sendPush(['u1'], morningMessage(today, ['A']))).toBe('no_device');
  });
});
