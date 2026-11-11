import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// next/server's after() only works inside a request, so run the task right away.
vi.mock('next/server', () => ({
  after: (task: () => Promise<unknown>) => {
    void task();
  },
}));

import { interpretDevices, listDevices } from '@/lib/push';

const APP_ID = '12345678-1234-1234-1234-123456789abc';
const REST_KEY = 'not-a-real-key-tests-only';
const USER_ID = '0b0c0d0e-1111-4222-8333-444455556666';

const sub = (over: Record<string, unknown> = {}) => ({
  id: 'sub-android',
  type: 'ChromePush',
  token: 'https://fcm.googleapis.com/fcm/send/SECRET-PUSH-ADDRESS',
  enabled: true,
  notification_types: 1,
  device_model: 'Linux armv81',
  device_os: 'Android 14',
  sdk: '160000',
  ...over,
});

describe('interpretDevices', () => {
  it('keeps only what is worth showing, and never the push address', () => {
    const r = interpretDevices(200, { identity: { external_id: USER_ID }, subscriptions: [sub()] });
    expect(r).toEqual({ ok: true, devices: [{ id: 'sub-android', kind: 'chrome', enabled: true, model: 'Linux armv81', os: 'Android 14' }] });
    expect(JSON.stringify(r)).not.toMatch(/SECRET-PUSH-ADDRESS|fcm\.googleapis|token/);
  });

  it('tells browsers apart and reports switched-off devices', () => {
    const r = interpretDevices(200, {
      subscriptions: [sub({ id: 'a', type: 'FirefoxPush' }), sub({ id: 'b', type: 'SafariPush', enabled: false }), sub({ id: 'c', type: 'AndroidPush' })],
    });
    expect(r.ok && r.devices.map(d => [d.id, d.kind, d.enabled])).toEqual([
      ['a', 'firefox', true],
      ['b', 'safari', false],
      ['c', 'other', true],
    ]);
  });

  it('ignores email and text-message subscriptions and rows without an id', () => {
    const r = interpretDevices(200, { subscriptions: [sub({ id: 'e', type: 'Email' }), sub({ id: 's', type: 'SMS' }), sub({ id: '' }), 'junk', null] });
    expect(r).toEqual({ ok: true, devices: [] });
  });

  it('treats "no such person" (404) as no devices, and any other failure as unknown', () => {
    expect(interpretDevices(404, { errors: [{ title: 'No user with this external_id found' }] })).toEqual({ ok: true, devices: [] });
    expect(interpretDevices(401, {})).toEqual({ ok: false });
    expect(interpretDevices(500, null)).toEqual({ ok: false });
  });

  it('copes with a missing or odd body', () => {
    expect(interpretDevices(200, null)).toEqual({ ok: true, devices: [] });
    expect(interpretDevices(200, { subscriptions: 'nope' })).toEqual({ ok: true, devices: [] });
    expect(interpretDevices(200, {})).toEqual({ ok: true, devices: [] });
  });

  it('shortens long or messy text', () => {
    const r = interpretDevices(200, { subscriptions: [sub({ device_model: `  ${'x'.repeat(200)}\n\n y `, device_os: 7 })] });
    expect(r.ok && r.devices[0].model.length).toBeLessThanOrEqual(60);
    expect(r.ok && r.devices[0].os).toBe('');
  });
});

describe('listDevices', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    process.env.ONESIGNAL_APP_ID = APP_ID;
    process.env.ONESIGNAL_REST_API_KEY = REST_KEY;
    delete process.env.ONESIGNAL_API_URL;
    delete process.env.VERCEL_ENV;
    fetchMock = vi.fn(async () => new Response(JSON.stringify({ subscriptions: [sub()] }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    delete process.env.ONESIGNAL_APP_ID;
    delete process.env.ONESIGNAL_REST_API_KEY;
    vi.unstubAllGlobals();
    errorSpy.mockRestore();
  });

  it('asks OneSignal about exactly this person, with the key in the header only', async () => {
    const devices = await listDevices(USER_ID);
    expect(devices).toHaveLength(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`https://api.onesignal.com/apps/${APP_ID}/users/by/external_id/${USER_ID}`);
    expect((init.headers as Record<string, string>).Authorization).toBe(`Key ${REST_KEY}`);
    expect(url).not.toContain(REST_KEY);
  });

  it('escapes the person id in the address', async () => {
    await listDevices('a/b?c');
    expect((fetchMock.mock.calls[0] as [string])[0]).toMatch(/external_id\/a%2Fb%3Fc$/);
  });

  it('returns null (unknown) when OneSignal refuses, without logging the answer', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ errors: ['Invalid REST API key'], subscriptions: [sub()] }), { status: 401 }));
    expect(await listDevices(USER_ID)).toBeNull();
    expect(JSON.stringify(errorSpy.mock.calls)).not.toMatch(/SECRET-PUSH-ADDRESS|Invalid REST/);
  });

  it('returns null when OneSignal cannot be reached', async () => {
    fetchMock.mockRejectedValueOnce(new Error('network down'));
    expect(await listDevices(USER_ID)).toBeNull();
  });

  it('returns null and sends nothing when push is not set up', async () => {
    delete process.env.ONESIGNAL_APP_ID;
    expect(await listDevices(USER_ID)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
