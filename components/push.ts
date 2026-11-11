// Browser side of push notifications (OneSignal Web SDK v16).
//
// The SDK is only loaded on a device that already has notifications turned on, or when someone presses
// "Turn on notifications". Phones are linked to a person by setting OneSignal's external id to their user id,
// which is how the server finds them (see lib/push.ts). Nothing about devices is stored in our database.

import { playTone, unlockAudio } from '@/components/audio';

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

export type PushPhase = 'checking' | 'unconfigured' | 'unsupported' | 'ios-install' | 'blocked' | 'off' | 'on' | 'error';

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
 * (Android; iPhones ignore vibration). The notification itself still shows as usual.
 */
export function alarmIfUrgent(data: Record<string, unknown> | undefined): void {
  if (data?.kind !== 'switch-groups') return;
  try {
    unlockAudio();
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
    return os.User.PushSubscription.optedIn ? 'on' : 'off';
  } catch {
    return 'error';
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
    for (let i = 0; i < 32 && !(os.User.PushSubscription.optedIn && os.User.PushSubscription.id); i++) {
      await new Promise(r => setTimeout(r, 250));
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, message: `Could not turn notifications on: ${e instanceof Error ? e.message : 'unknown error'}. Reload the page and try again.` };
  }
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
