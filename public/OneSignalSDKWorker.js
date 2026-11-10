// OneSignal's service worker: this is what shows push notifications when the page is closed.
// It must live at the site root. proxy.ts leaves this file out of the Content-Security-Policy rules so it can load OneSignal's code.
importScripts('https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.sw.js');
