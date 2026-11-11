// Isomorphic (no server-only imports). The Settings page uses it to explain, in plain words, why a phone is not getting
// notifications; the server uses the KnownDevice type for what OneSignal says about a person's devices.
// It is pure on purpose, so every rule can be tested without a browser or a phone.

export type Platform = 'android' | 'ios' | 'desktop';

/** What this browser knows about itself. */
export interface DeviceFacts {
  permission: 'granted' | 'denied' | 'default' | 'unsupported';
  /** Notifications are switched on in the app on this device (the SDK has not been told to opt out). */
  optedIn: boolean;
  /** This device's id at the notification service. Null when it never finished signing up. */
  subscriptionId: string | null;
  /** The background helper that shows notifications while the app is closed is running. */
  worker: boolean;
  /** Running as an installed app rather than a browser tab. */
  installed: boolean;
  platform: Platform;
  browser: string;
}

/** One device the notification service has for a person. Never carries the push address (token). */
export interface KnownDevice {
  id: string;
  kind: 'chrome' | 'firefox' | 'safari' | 'other';
  enabled: boolean;
  model: string;
  os: string;
}

export interface Check {
  label: string;
  ok: boolean;
  detail: string;
}

export interface Diagnosis {
  ok: boolean;
  headline: string;
  checks: Check[];
  /** What to do next, in order. */
  steps: string[];
}

export function detectBrowser(ua: string): string {
  if (/SamsungBrowser/i.test(ua)) return 'Samsung Internet';
  if (/Edg(e|A|iOS)?\//.test(ua)) return 'Edge';
  if (/OPR\/|Opera/.test(ua)) return 'Opera';
  if (/Firefox|FxiOS/.test(ua)) return 'Firefox';
  if (/Chrome|CriOS|Chromium/.test(ua)) return 'Chrome';
  if (/Safari/.test(ua)) return 'Safari';
  return 'This browser';
}

export function detectPlatform(ua: string, maxTouchPoints = 0): Platform {
  if (/Android/i.test(ua)) return 'android';
  if (/iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1)) return 'ios';
  return 'desktop';
}

/** "Chrome, Edge or Samsung Internet · SM-S911U · Android 14" */
export function describeDevice(d: KnownDevice): string {
  const kind = { chrome: 'Chrome, Edge or Samsung Internet', firefox: 'Firefox', safari: 'Safari', other: 'Other browser' }[d.kind];
  return [kind, d.model, d.os].filter(Boolean).join(' · ');
}

/** What blocks notifications on an Android phone even though the app says they are on. Most common first. */
export const ANDROID_PHONE_STEPS: string[] = [
  'Open the phone\'s Settings, then Notifications, then App notifications. Find the browser you use (Chrome or Samsung Internet), or "Athletics Hub" if you installed it, and make sure it is allowed. Open its categories: the one for websites must be on and set to make a sound or pop up, not "Silent".',
  'Turn off Do Not Disturb, Focus and Battery saver, or allow this app through them.',
  'On a Samsung phone: Settings, then Battery, then Background usage limits. Turn off "Put unused apps to sleep", and take Chrome (or Samsung Internet) out of "Sleeping apps" and "Deep sleeping apps". Then open Settings, Apps, the browser, Battery, and choose Unrestricted. This is the most common reason a Samsung phone stays silent.',
  'Make sure Data saver is off, and that background data is allowed for the browser.',
  'Try once on mobile data instead of the school Wi-Fi. Some school networks block the Google service that delivers notifications to Android phones.',
  'Open the browser once so it is awake, then press "Send me a test" again.',
];

export const IOS_PHONE_STEPS: string[] = [
  'Open Settings, then Notifications, then Athletics Hub, and make sure Allow Notifications is on.',
  'Turn off Focus or Do Not Disturb, or allow Athletics Hub through it.',
  'Open Athletics Hub from the Home Screen icon (not from a Safari tab) and press "Send me a test" again.',
];

export const COMPUTER_STEPS: string[] = [
  'Check that your computer is not in Do Not Disturb or Focus mode.',
  'In your computer\'s notification settings, make sure the browser is allowed to show notifications.',
  'Keep the browser open (it can be in the background) and press "Send me a test" again.',
];

export function phoneSteps(platform: Platform): string[] {
  return platform === 'android' ? ANDROID_PHONE_STEPS : platform === 'ios' ? IOS_PHONE_STEPS : COMPUTER_STEPS;
}

const FIX_BUTTON = 'Press "Fix this device" below.';

/**
 * Looks at this device and at what the notification service has for the person, and says what is wrong (or that the app
 * side is fine and the phone's own settings are the likely cause). `known` is null when the service could not be asked.
 */
export function diagnose(facts: DeviceFacts, known: KnownDevice[] | null): Diagnosis {
  const listed = facts.subscriptionId === null ? null : (known?.find(d => d.id === facts.subscriptionId) ?? null);
  const checks: Check[] = [
    {
      label: 'The browser allows notifications',
      ok: facts.permission === 'granted',
      detail: { granted: 'Allowed', denied: 'Blocked for this site', default: 'Not asked yet', unsupported: 'This browser cannot do it' }[facts.permission],
    },
    { label: 'Notifications are turned on in the app', ok: facts.optedIn, detail: facts.optedIn ? 'On' : 'Off on this device' },
    {
      label: 'This device finished signing up',
      ok: facts.subscriptionId !== null,
      detail: facts.subscriptionId !== null ? 'Signed up' : 'It allowed notifications but never finished registering',
    },
    { label: 'The helper that shows notifications is running', ok: facts.worker, detail: facts.worker ? 'Running' : 'Not running' },
  ];
  if (known !== null) {
    checks.push({
      label: 'The notification service lists this device under your account',
      ok: listed?.enabled === true,
      detail: listed ? (listed.enabled ? 'Listed and on' : 'Listed, but switched off') : known.length === 0 ? 'It has no device for your account' : `Not listed (it has ${known.length} other ${known.length === 1 ? 'device' : 'devices'})`,
    });
  }

  const samsungTip =
    facts.browser === 'Samsung Internet'
      ? ['Samsung Internet is less reliable for notifications than Chrome. Open this site in Chrome, install it from Chrome\'s menu (Add to Home screen, then Install), sign in there and turn notifications on there.']
      : [];
  const result = (headline: string, steps: string[], ok = false): Diagnosis => ({ ok, headline, checks, steps });

  if (facts.permission === 'unsupported') {
    return result('This browser cannot receive notifications.', ['Open Athletics Hub in Chrome (Android and computers), Firefox, Edge or Safari, then try again.']);
  }
  if (facts.permission === 'denied') {
    return result('Notifications are blocked for this site.', [
      'Tap the lock icon next to the address (or the browser\'s menu, then Site settings), allow Notifications for this site, then reload the page.',
      'On Android you can also hold the app icon, tap the info button, then Notifications.',
    ]);
  }
  if (facts.permission === 'default') {
    return result('Notifications have not been allowed on this device yet.', ['Press "Turn on notifications" and choose Allow when the browser asks.']);
  }
  if (!facts.optedIn) {
    return result('Notifications are switched off in the app on this device.', ['Press "Turn on notifications".']);
  }
  if (facts.subscriptionId === null) {
    return result('This device allowed notifications but never finished signing up, so nothing can reach it.', [
      FIX_BUTTON,
      'Still stuck? Close the app completely and open it again, then press "Fix this device" once more.',
      'Make sure you are not in a private or incognito window, and that no ad blocker, VPN or school filter is blocking onesignal.com.',
      ...samsungTip,
      'Last resort: in the browser\'s Site settings for this site, choose Clear & reset, then sign in and turn notifications on again.',
    ]);
  }
  if (!facts.worker) {
    return result('The helper that shows notifications while the app is closed is not running.', [
      'Reload the page, or close the app completely and open it again.',
      FIX_BUTTON,
      ...samsungTip,
    ]);
  }
  if (listed === null && known !== null) {
    return result('This device is signed up, but the notification service does not have it listed under your account.', [
      FIX_BUTTON,
      'If that does not help, sign out, sign in again, and turn notifications on once more.',
      ...samsungTip,
    ]);
  }
  if (listed && !listed.enabled) {
    return result('The notification service has this device switched off.', [FIX_BUTTON]);
  }
  return result(
    known === null
      ? 'This device is set up correctly. (The notification service could not be reached just now, so its side was not checked.)'
      : 'Everything on the app side is working. If a test still does not appear, the phone itself is blocking it:',
    phoneSteps(facts.platform),
    true,
  );
}
