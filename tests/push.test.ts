import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addDaysYmd, ymdInTz } from '@/lib/time';
import {
  copiedDayMessage,
  dayWord,
  morningMessage,
  sameWorkout,
  workoutChangeMessage,
  type WorkoutLike,
} from '@/lib/push-messages';

// next/server's after() only works inside a request, so run the task right away and let the tests wait for it.
const { pending } = vi.hoisted(() => ({ pending: [] as Promise<unknown>[] }));
vi.mock('next/server', () => ({
  after: (task: () => Promise<unknown>) => {
    pending.push(task());
  },
}));
vi.mock('@/lib/users', () => ({ listActiveUserIds: vi.fn(async () => ['u1', 'u2', 'u3']) }));

import { pushConfig } from '@/lib/env';
import { interpret, notifyCopiedDay, notifyWorkout, sendMorningPush, sendPush } from '@/lib/push';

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
  pending.length = 0;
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

describe('who gets told, and what it says', () => {
  it('only cares about today and tomorrow', () => {
    expect(dayWord(today)).toBe('Today');
    expect(dayWord(tomorrow)).toBe('Tomorrow');
    expect(dayWord(addDaysYmd(today, 2))).toBeNull();
    expect(dayWord(addDaysYmd(today, -1))).toBeNull();
    expect(workoutChangeMessage('added', workout({ date: addDaysYmd(today, 5) }))).toBeNull();
  });

  it('words added, updated and removed differently and names the day', () => {
    expect(workoutChangeMessage('added', workout())).toMatchObject({ title: 'New workout · Football', body: 'Today at 3:30 PM: Lower body' });
    expect(workoutChangeMessage('updated', workout({ date: tomorrow, startTime: null }))).toMatchObject({
      title: 'Workout updated · Football',
      body: 'Tomorrow: Lower body',
    });
    expect(workoutChangeMessage('removed', workout())).toMatchObject({ title: 'Workout removed · Football', body: 'Today: Lower body is no longer scheduled' });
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

  it('sums up a copied day in one message and the morning in another', () => {
    expect(copiedDayMessage(tomorrow, ['Football', 'Volleyball'])).toMatchObject({ title: '2 workouts added · Tomorrow', body: 'Football, Volleyball' });
    expect(copiedDayMessage(addDaysYmd(today, 9), ['Football'])).toBeNull();
    expect(copiedDayMessage(today, [])).toBeNull();
    expect(morningMessage(today, ['Football']).body).toBe('1 session: Football');
    expect(morningMessage(today, ['A', 'B', 'C', 'D', 'E', 'F', 'G']).body).toBe('7 sessions: A, B, C, D, E +2 more');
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
    expect(JSON.stringify(body)).not.toContain(REST_KEY);
  });

  it('does nothing, and makes no network call, when push is not set up', async () => {
    delete process.env.ONESIGNAL_REST_API_KEY;
    expect(await sendPush(['u1'], morningMessage(today, ['Football']))).toBe('not_configured');
    notifyWorkout('added', workout(), 'u1');
    notifyCopiedDay(today, [{ team: 'Football' }], 'u1');
    expect(await sendMorningPush(today, ['Football'])).toBe('not_configured');
    await Promise.all(pending);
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

describe('workout notifications', () => {
  it('goes to everyone except the person who made the change', async () => {
    notifyWorkout('updated', workout(), 'u2');
    await Promise.all(pending);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(bodyOf(0).include_aliases.external_id).toEqual(['u1', 'u3']);
  });

  it('stays quiet for workouts that are not for today or tomorrow', async () => {
    notifyWorkout('added', workout({ date: addDaysYmd(today, 4) }), 'u1');
    await Promise.all(pending);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends one message for a whole copied day', async () => {
    notifyCopiedDay(tomorrow, [{ team: 'Football' }, { team: 'Volleyball' }, { team: 'Track' }], 'u1');
    await Promise.all(pending);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(bodyOf(0).headings.en).toBe('3 workouts added · Tomorrow');
  });

  it('sends the morning message to every active person', async () => {
    expect(await sendMorningPush(today, ['Football', 'Track'])).toBe('sent');
    expect(bodyOf(0).include_aliases.external_id).toEqual(['u1', 'u2', 'u3']);
    expect(bodyOf(0).contents.en).toBe('2 sessions: Football, Track');
  });
});
