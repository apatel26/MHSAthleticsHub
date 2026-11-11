import { describe, expect, it } from 'vitest';
import {
  ANDROID_PHONE_STEPS,
  COMPUTER_STEPS,
  IOS_PHONE_STEPS,
  describeDevice,
  detectBrowser,
  detectPlatform,
  diagnose,
  phoneSteps,
  type DeviceFacts,
  type KnownDevice,
} from '@/lib/push-diagnosis';

const SAMSUNG_CHROME = 'Mozilla/5.0 (Linux; Android 14; SM-S911U) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
const SAMSUNG_INTERNET = 'Mozilla/5.0 (Linux; Android 14; SAMSUNG SM-S911U) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
const MAC_SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15';
const FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:126.0) Gecko/20100101 Firefox/126.0';
const EDGE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0';

const good = (over: Partial<DeviceFacts> = {}): DeviceFacts => ({
  permission: 'granted',
  optedIn: true,
  subscriptionId: 'sub-1',
  worker: true,
  installed: true,
  platform: 'android',
  browser: 'Chrome',
  ...over,
});
const listed = (over: Partial<KnownDevice> = {}): KnownDevice => ({ id: 'sub-1', kind: 'chrome', enabled: true, model: 'Linux armv81', os: 'Android 14', ...over });

describe('detectBrowser / detectPlatform', () => {
  it('tells browsers apart (Samsung Internet and Edge also say "Chrome")', () => {
    expect(detectBrowser(SAMSUNG_INTERNET)).toBe('Samsung Internet');
    expect(detectBrowser(SAMSUNG_CHROME)).toBe('Chrome');
    expect(detectBrowser(EDGE)).toBe('Edge');
    expect(detectBrowser(FIREFOX)).toBe('Firefox');
    expect(detectBrowser(IPHONE)).toBe('Safari');
    expect(detectBrowser('')).toBe('This browser');
  });
  it('finds the platform', () => {
    expect(detectPlatform(SAMSUNG_CHROME)).toBe('android');
    expect(detectPlatform(IPHONE)).toBe('ios');
    expect(detectPlatform(MAC_SAFARI)).toBe('desktop');
    expect(detectPlatform(MAC_SAFARI, 5)).toBe('ios'); // an iPad that pretends to be a Mac
    expect(detectPlatform(FIREFOX)).toBe('desktop');
  });
});

describe('diagnose', () => {
  it('is all clear when the app side is fine, and then points at the phone itself (Android)', () => {
    const d = diagnose(good(), [listed()]);
    expect(d.ok).toBe(true);
    expect(d.checks.every(c => c.ok)).toBe(true);
    expect(d.steps).toEqual(ANDROID_PHONE_STEPS);
    expect(d.steps.join(' ')).toMatch(/Sleeping apps/);
  });

  it('gives iPhone and computer people their own checklists', () => {
    expect(diagnose(good({ platform: 'ios' }), [listed()]).steps).toEqual(IOS_PHONE_STEPS);
    expect(diagnose(good({ platform: 'desktop' }), [listed()]).steps).toEqual(COMPUTER_STEPS);
    expect(phoneSteps('android')).toBe(ANDROID_PHONE_STEPS);
  });

  it('still passes when the service could not be asked, and says it did not check that side', () => {
    const d = diagnose(good(), null);
    expect(d.ok).toBe(true);
    expect(d.checks).toHaveLength(4);
    expect(d.headline).toMatch(/could not be reached/);
  });

  it('"says on but nothing arrives": a device that allowed notifications but never registered is caught', () => {
    const d = diagnose(good({ subscriptionId: null }), []);
    expect(d.ok).toBe(false);
    expect(d.headline).toMatch(/never finished signing up/);
    expect(d.steps[0]).toMatch(/Fix this device/);
    expect(d.checks.find(c => c.label === 'This device finished signing up')?.ok).toBe(false);
  });

  it('suggests Chrome when Samsung Internet will not register', () => {
    const d = diagnose(good({ subscriptionId: null, browser: 'Samsung Internet' }), []);
    expect(d.steps.join(' ')).toMatch(/Open this site in Chrome/);
    expect(diagnose(good({ subscriptionId: null, browser: 'Chrome' }), []).steps.join(' ')).not.toMatch(/Open this site in Chrome/);
  });

  it('catches a blocked or not-yet-asked permission before anything else', () => {
    expect(diagnose(good({ permission: 'denied' }), null).headline).toMatch(/blocked/);
    expect(diagnose(good({ permission: 'default', optedIn: false, subscriptionId: null }), null).headline).toMatch(/not been allowed/);
    expect(diagnose(good({ permission: 'unsupported' }), null).headline).toMatch(/cannot receive/);
  });

  it('catches notifications switched off in the app', () => {
    expect(diagnose(good({ optedIn: false }), [listed()]).headline).toMatch(/switched off in the app/);
  });

  it('catches a missing background helper', () => {
    const d = diagnose(good({ worker: false }), [listed()]);
    expect(d.ok).toBe(false);
    expect(d.headline).toMatch(/helper/);
  });

  it('catches a device the service has never heard of for this account', () => {
    const none = diagnose(good(), []);
    expect(none.ok).toBe(false);
    expect(none.headline).toMatch(/does not have it listed/);
    expect(none.checks.at(-1)?.detail).toMatch(/no device for your account/);
    const other = diagnose(good(), [listed({ id: 'someone-elses-phone' }), listed({ id: 'another' })]);
    expect(other.ok).toBe(false);
    expect(other.checks.at(-1)?.detail).toBe('Not listed (it has 2 other devices)');
  });

  it('catches a device the service has switched off', () => {
    const d = diagnose(good(), [listed({ enabled: false })]);
    expect(d.ok).toBe(false);
    expect(d.headline).toMatch(/switched off/);
  });

  it('never puts anything secret in its words (no tokens, no keys)', () => {
    const text = JSON.stringify(diagnose(good(), [listed()]));
    expect(text).not.toMatch(/token|rest.?key|secret/i);
  });
});

describe('describeDevice', () => {
  it('writes one readable line and skips empty parts', () => {
    expect(describeDevice(listed())).toBe('Chrome, Edge or Samsung Internet · Linux armv81 · Android 14');
    expect(describeDevice(listed({ kind: 'safari', model: '', os: '' }))).toBe('Safari');
  });
});
