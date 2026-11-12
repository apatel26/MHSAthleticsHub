// Browser side of push notifications (OneSignal Web SDK v16).
//
// The SDK is only loaded on a device that already has notifications turned on, or when someone presses
// "Turn on notifications". Phones are linked to a person by setting OneSignal's external id to their user id,
// which is how the server finds them (see lib/push.ts). Nothing about devices is stored in our database.

import { playTone, unlockAudio } from '@/components/audio';
import { detectBrowser, detectPlatform, type DeviceFacts } from '@/lib/push-diagnosis';

const SDK_URL = 'https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.page.js';
const WORKER_PATH = 'OneSignalSDKWorker.js';

interface OneSignalSdk {
  init(options: { appId: string; serviceWorkerPath?: string; notifyButton?: { enable: boolean }; allowLocalhostAsSecureOrigin?: boolean }): Promise<void>;
  login(externalId: string): Promise<void>;
  logout(): Promise<void>;
  Notifications?: {
    addEventListener(event: 'foregroundWillDisplay', handler: (e: { notification: { additionalData?: Record<string, unknown> } }) => void): void;
  };
  User: {
    PushSubscription: {
      readonly optedIn?: boolean;
      readonly id?: string | null;
      optIn(): Promise<void>;
      optOut(): Promise<void>;
    };
  };
}

type OneSignalWindow = Window & { OneSignalDeferred?: Array<(os: OneSignalSdk) => void | Promise<void>> };

/** 'stuck' = the browser allowed notifications but this device never finished signing up, so nothing can reach it. */
export type PushPhase = 'checking' | 'unconfigured' | 'unsupported' | 'ios-install' | 'blocked' | 'off' | 'on' | 'stuck' | 'error';

export const STUCK_HELP =
  'This device allowed notifications but did not finish signing up with the notification service, so nothing can reach it yet. Press "Fix this device". If it keeps happening, press "Check this device" for the next steps.';

export const BLOCKED_HELP =
  "Notifications are blocked for this site in your browser. Allow them in the browser's site settings (tap the lock icon next to the address), then reload this page.";

let sdk: Promise<OneSignalSdk> | null = null;
let activeAppId: string | null = null;
let linkedUserId: string | null = null;

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      v => {
        clearTimeout(timer);
        resolve(v);
      },
      e => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

/**
 * "Switch groups" arrived while this page is open: sound the same loud alarm the TV uses and vibrate the phone
 * (Android; iPhones ignore vibration). The "1 minute warning" gets a shorter, gentler cue (the double beep and one short
 * buzz), so the two cannot be mistaken for each other. The notification itself still shows as usual.
 */
export function alarmIfUrgent(data: Record<string, unknown> | undefined): void {
  const kind = data?.kind;
  if (kind !== 'switch-groups' && kind !== 'switch-warning') return;
  try {
    unlockAudio();
    if (kind === 'switch-warning') {
      playTone('ten', 1);
      navigator.vibrate?.([300, 150, 300]);
      return;
    }
    playTone('switch', 1);
    navigator.vibrate?.([500, 150, 500, 150, 500, 150, 900]);
  } catch {
    /* sound or vibration is best effort */
  }
}

/** Whether this browser can do push, and what to tell the person if not. */
export function pushSupport(): 'ok' | 'ios-install' | 'unsupported' {
  if (typeof window === 'undefined') return 'unsupported';
  if ('Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window) return 'ok';
  // iPhones and iPads only allow push for an app that was added to the Home Screen.
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return ios ? 'ios-install' : 'unsupported';
}

/** Tells this module which OneSignal app the dashboard uses (so sign-out can unlink the device). */
export function configurePush(appId: string | null): void {
  activeAppId = appId;
}

function loadSdk(appId: string): Promise<OneSignalSdk> {
  if (sdk) return sdk;
  sdk = withTimeout(
    new Promise<OneSignalSdk>((resolve, reject) => {
      const w = window as OneSignalWindow;
      w.OneSignalDeferred = w.OneSignalDeferred || [];
      w.OneSignalDeferred.push(async os => {
        try {
          await os.init({
            appId,
            serviceWorkerPath: WORKER_PATH,
            notifyButton: { enable: false }, // we have our own button on the Settings page
            ...(location.hostname === 'localhost' ? { allowLocalhostAsSecureOrigin: true } : {}),
          });
          // A web push cannot carry its own sound, so when the app is open the page plays the alarm itself.
          os.Notifications?.addEventListener('foregroundWillDisplay', e => alarmIfUrgent(e.notification.additionalData));
          resolve(os);
        } catch (e) {
          reject(e);
        }
      });
      const script = document.createElement('script');
      script.src = SDK_URL;
      script.defer = true;
      script.onerror = () => reject(new Error('The notification service could not be loaded'));
      document.head.appendChild(script);
    }),
    20_000,
    'The notification service took too long to start',
  );
  return sdk;
}

/** Links this device to the signed-in person. Safe to call on every page load. */
export async function attachUser(appId: string, userId: string): Promise<OneSignalSdk> {
  const os = await loadSdk(appId);
  if (linkedUserId !== userId) {
    await os.login(userId);
    linkedUserId = userId;
  }
  return os;
}

/** What the Settings card should show for this device right now. */
export async function readPushPhase(appId: string | null): Promise<PushPhase> {
  if (!appId) return 'unconfigured';
  const support = pushSupport();
  if (support === 'ios-install') return 'ios-install';
  if (support !== 'ok') return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  if (Notification.permission !== 'granted') return 'off';
  try {
    const os = await loadSdk(appId);
    if (!os.User.PushSubscription.optedIn) return 'off';
    // "On" has to mean a notification can actually arrive, so the device must hold an id from the notification service.
    // (Android can allow notifications yet never finish registering; showing "On" then is what made it look fine but stay silent.)
    return (await waitForSubscriptionId(os, 4000)) ? 'on' : 'stuck';
  } catch {
    return 'error';
  }
}

/** Waits for this device's id from the notification service. It is there at once for a registered device. */
async function waitForSubscriptionId(os: OneSignalSdk, ms: number): Promise<boolean> {
  for (let waited = 0; ; waited += 250) {
    if (os.User.PushSubscription.optedIn && os.User.PushSubscription.id) return true;
    if (waited >= ms) return false;
    await new Promise(r => setTimeout(r, 250));
  }
}

/** Ask permission, then subscribe this device and link it to the person. */
export async function enablePush(appId: string, userId: string): Promise<{ ok: true } | { ok: false; message: string }> {
  if (pushSupport() !== 'ok') return { ok: false, message: 'This browser cannot receive push notifications.' };
  // The permission box must be opened straight from the button press (Safari is strict about this), so it comes first.
  let permission = Notification.permission;
  if (permission === 'default') permission = await Notification.requestPermission();
  if (permission === 'denied') return { ok: false, message: BLOCKED_HELP };
  if (permission !== 'granted') return { ok: false, message: 'The permission box was closed. Press the button to try again.' };
  try {
    const os = await attachUser(appId, userId);
    await os.User.PushSubscription.optIn();
    // The device takes a moment to register; wait so the "on" state and the test button are truthful.
    // If it never gets an id it is NOT on, however politely the browser said yes (this is the Android "says on, gets nothing" case).
    if (!(await waitForSubscriptionId(os, 10_000))) return { ok: false, message: STUCK_HELP };
    return { ok: true };
  } catch (e) {
    return { ok: false, message: `Could not turn notifications on: ${e instanceof Error ? e.message : 'unknown error'}. Reload the page and try again.` };
  }
}

/**
 * "Fix this device": switches the device off and on again so it registers from scratch. Fixes a device that allowed
 * notifications but never finished signing up. Asks for permission first if it was never given.
 */
export async function repairPush(appId: string, userId: string): Promise<{ ok: true } | { ok: false; message: string }> {
  if (pushSupport() !== 'ok') return { ok: false, message: 'This browser cannot receive push notifications.' };
  if (Notification.permission === 'granted') {
    try {
      const os = await attachUser(appId, userId);
      await os.User.PushSubscription.optOut();
      await new Promise(r => setTimeout(r, 600));
    } catch {
      /* turning it back on below reports any real problem */
    }
  }
  return enablePush(appId, userId);
}

/** Everything this browser can tell about itself, for the "Check this device" panel. */
export async function readDeviceFacts(appId: string): Promise<DeviceFacts> {
  const ua = navigator.userAgent;
  const support = pushSupport();
  const permission: DeviceFacts['permission'] = support === 'ok' ? Notification.permission : 'unsupported';
  let optedIn = false;
  let subscriptionId: string | null = null;
  if (support === 'ok' && permission === 'granted') {
    try {
      const os = await withTimeout(loadSdk(appId), 8000, 'slow');
      optedIn = os.User.PushSubscription.optedIn === true;
      subscriptionId = os.User.PushSubscription.id ?? null;
    } catch {
      /* the checks below show it as not signed up */
    }
  }
  let worker = false;
  try {
    const registrations = await navigator.serviceWorker.getRegistrations();
    worker = registrations.some(r => r.active && /OneSignalSDKWorker/i.test(r.active.scriptURL));
  } catch {
    /* no service worker support */
  }
  const installed = window.matchMedia?.('(display-mode: standalone)').matches === true || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return { permission, optedIn, subscriptionId, worker, installed, platform: detectPlatform(ua, navigator.maxTouchPoints), browser: detectBrowser(ua) };
}

/** Stop notifications on this device (the browser permission stays granted so turning back on is one press). */
export async function disablePush(appId: string): Promise<void> {
  const os = await loadSdk(appId);
  await os.User.PushSubscription.optOut();
}

/**
 * Called when someone signs out: unlink this device from their account so the next person to sign in on it
 * does not get their notifications. Time-boxed so it can never hold up signing out.
 */
export async function pushLogout(): Promise<void> {
  if (!activeAppId || pushSupport() !== 'ok' || Notification.permission !== 'granted') return;
  try {
    const os = await withTimeout(loadSdk(activeAppId), 2500, 'not ready');
    await withTimeout(os.logout(), 2000, 'slow');
    linkedUserId = null;
  } catch {
    // Best effort only.
  }
}
