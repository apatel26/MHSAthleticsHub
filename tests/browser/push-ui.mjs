#!/usr/bin/env node
/**
 * Real-browser test of the push notification screens and plumbing. Drives a RUNNING copy of the app and the PREVIEW database.
 *
 *   # push set up (fake OneSignal address, fake App ID: enough to check the page, CSP and service worker)
 *   ONESIGNAL_API_URL=http://127.0.0.1:3199 ONESIGNAL_APP_ID=00000000-0000-4000-8000-0000000000aa \
 *   ONESIGNAL_REST_API_KEY=e2e-test-key RESEND_API_KEY= npm run dev -- -p 3100
 *   npm run test:push-browser
 *
 *   # push NOT set up: start the app without the ONESIGNAL_* variables and run  PUSH_EXPECT=off npm run test:push-browser
 *
 * It needs internet access to cdn.onesignal.com (it loads OneSignal's real script to prove the strict security policy allows
 * it). Real delivery to a phone cannot be tested here: that needs the real OneSignal App ID and a real device.
 */
import { chromium, webkit } from 'playwright';
import { createClient } from '@supabase/supabase-js';
import bcrypt from 'bcryptjs';
import { blindIndex, encryptField } from '../../scripts/admin-crypto.mjs';

process.loadEnvFile('.env.local');

const BASE = process.env.E2E_BASE ?? 'http://localhost:3100';
const ORIGIN = new URL(BASE).origin;
if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(ORIGIN)) throw new Error('The browser test only runs against localhost');
const ENGINE = process.env.ENGINE === 'webkit' ? 'webkit' : 'chromium';
const EXPECT = process.env.PUSH_EXPECT === 'off' ? 'off' : 'on';
const env = process.env;
if (env.PREVIEW_SUPABASE_URL === env.SUPABASE_URL) throw new Error('Refusing to run: preview and production URLs match');
const db = createClient(env.PREVIEW_SUPABASE_URL, env.PREVIEW_SUPABASE_SECRET_KEY, { auth: { persistSession: false } });

const startedAt = new Date(Date.now() - 2000).toISOString();
const stamp = Date.now().toString(36);
const username = `pw.push.${stamp}`;
const password = 'ab12';
const email = `${username}@example.invalid`;

let failed = 0;
const ok = (name, cond, detail = '') => {
  if (!cond) failed++;
  console.log(`  ${cond ? '✓' : '✗'} ${name}${!cond && detail ? `  -> ${detail}` : ''}`);
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

const { data: urow, error: uerr } = await db
  .from('ath_users')
  .insert({
    username_idx: blindIndex(username, 'username', env.BLIND_INDEX_SECRET),
    username_enc: encryptField(username, 'ath_users.username', env.ENCRYPTION_KEY),
    full_name_enc: encryptField('Push Tester', 'ath_users.full_name', env.ENCRYPTION_KEY),
    email_enc: encryptField(email, 'ath_users.email', env.ENCRYPTION_KEY),
    email_idx: blindIndex(email, 'email', env.BLIND_INDEX_SECRET),
    password_hash: await bcrypt.hash(password, 12),
    must_change_password: false,
    digest_enabled: false,
  })
  .select('id')
  .single();
if (uerr) throw new Error(uerr.message);
const userId = urow.id;

/** Makes the page believe notifications are in the given state, and records any Content-Security-Policy violation. */
const initScript = state => `(() => {
  window.__csp = [];
  document.addEventListener('securitypolicyviolation', e => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));
  const N = window.Notification;
  if (!N || ${JSON.stringify(state)} === 'none') return;
  Object.defineProperty(N, 'permission', { get: () => window.__notif || ${JSON.stringify(state)}, configurable: true });
  N.requestPermission = async () => { window.__notif = 'granted'; return 'granted'; };
})();`;

async function openSettings(browser, { state = 'default', userAgent, strip = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 }, ignoreHTTPSErrors: true, ...(userAgent ? { userAgent } : {}) });
  await ctx.addInitScript(initScript(state));
  if (strip) {
    // What an iPhone Safari tab looks like: no Notification or PushManager at all.
    await ctx.addInitScript(`(() => { try { delete window.Notification; delete window.PushManager; } catch {} })();`);
  }
  const page = await ctx.newPage();
  const oneSignal = [];
  page.on('request', r => {
    if (/onesignal\.com/i.test(r.url())) oneSignal.push(r.url());
  });
  await page.goto(`${BASE}/login`);
  await page.waitForLoadState('networkidle');
  await page.locator('input[autocomplete="username"]').pressSequentially(username, { delay: 10 });
  await page.locator('input[autocomplete="current-password"]').pressSequentially(password, { delay: 10 });
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('**/dashboard**', { timeout: 20000 });
  await page.goto(`${BASE}/dashboard/settings`);
  await page.waitForLoadState('networkidle');
  return { ctx, page, oneSignal };
}

const csp = page => page.evaluate(() => window.__csp ?? []);
const heading = page => page.getByRole('heading', { name: 'Notifications' });

const browser = await (ENGINE === 'webkit' ? webkit : chromium).launch();
try {
  console.log(`\nPush notification screens (${ENGINE}, expecting push ${EXPECT === 'on' ? 'SET UP' : 'NOT set up'})`);

  if (EXPECT === 'off') {
    console.log('\n1. Push not set up');
    const { ctx, page, oneSignal } = await openSettings(browser, { state: 'granted' });
    ok('the Notifications card is there', await heading(page).isVisible());
    ok('it says notifications are not set up yet (and offers no button)', (await page.getByTestId('push-unconfigured').isVisible()) && (await page.getByRole('button', { name: 'Turn on notifications' }).count()) === 0);
    await sleep(1500);
    ok('nothing from OneSignal was loaded', oneSignal.length === 0, oneSignal.join(', '));
    ok('no security-policy violations', (await csp(page)).length === 0, (await csp(page)).join(' | '));
    await ctx.close();
  } else {
    console.log('\n1. The card for a device that has not turned notifications on');
    {
      const { ctx, page, oneSignal } = await openSettings(browser, { state: 'default' });
      ok('the Notifications card is there', await heading(page).isVisible());
      const turnOn = page.getByRole('button', { name: 'Turn on notifications' });
      if (ENGINE === 'chromium') {
        await turnOn.waitFor({ timeout: 10000 });
        ok('it offers "Turn on notifications"', await turnOn.isVisible());
      }
      await sleep(800);
      ok('OneSignal is NOT loaded until someone turns notifications on (nothing third-party for people who never opt in)', oneSignal.length === 0, oneSignal.join(', '));
      ok('the page itself has no security-policy violations', (await csp(page)).length === 0, (await csp(page)).join(' | '));
      await ctx.close();
    }

    if (ENGINE === 'chromium') {
      console.log('\n2. Pressing "Turn on notifications" (real OneSignal script, fake App ID)');
      const { ctx, page, oneSignal } = await openSettings(browser, { state: 'default' });
      await page.getByRole('button', { name: 'Turn on notifications' }).click();
      // The fake App ID cannot register, so OneSignal ends in an error. What matters: it LOADED under our policy and we handled the failure.
      for (let i = 0; i < 150 && !oneSignal.some(u => /cdn\.onesignal\.com\/sdks\/web\/v16\/OneSignalSDK\.page\.js/.test(u)); i++) await sleep(100);
      ok("OneSignal's script is requested after the button press", oneSignal.some(u => /cdn\.onesignal\.com\/sdks\/web\/v16\/OneSignalSDK\.page\.js/.test(u)), oneSignal.join(', '));
      await sleep(5000);
      const violations = await csp(page);
      ok("the strict Content-Security-Policy lets OneSignal's script and requests through (no violations)", violations.length === 0, violations.join(' | '));
      const more = oneSignal.filter(u => !/OneSignalSDK\.page\.js/.test(u));
      ok('the SDK went on to load its own parts and call its servers (so it really ran)', more.length > 0, oneSignal.join(', '));
      await ctx.close();
    }

    console.log('\n3. Service worker (what shows notifications when the page is closed)');
    if (ENGINE === 'chromium') {
      const { ctx, page } = await openSettings(browser, { state: 'default' });
      const res = await page.request.get(`${BASE}/OneSignalSDKWorker.js`);
      ok('the worker file is served at the site root', res.status() === 200 && /importScripts/.test(await res.text()));
      ok('...and carries no Content-Security-Policy of its own (so it may import OneSignal code)', !res.headers()['content-security-policy']);
      const state = await page.evaluate(async () => {
        try {
          const reg = await navigator.serviceWorker.register('/OneSignalSDKWorker.js', { scope: '/' });
          const sw = reg.installing || reg.waiting || reg.active;
          await new Promise((resolve, reject) => {
            if (sw.state === 'activated') return resolve();
            const t = setTimeout(() => reject(new Error('timed out in state ' + sw.state)), 20000);
            sw.addEventListener('statechange', () => {
              if (sw.state === 'activated') {
                clearTimeout(t);
                resolve();
              }
              if (sw.state === 'redundant') {
                clearTimeout(t);
                reject(new Error('worker became redundant'));
              }
            });
          });
          await reg.unregister();
          return 'activated';
        } catch (e) {
          return 'failed: ' + e.message;
        }
      });
      ok("the worker installs and activates under our policy (OneSignal's worker code loads inside it)", state === 'activated', state);
      ok('no security-policy violations', (await csp(page)).length === 0, (await csp(page)).join(' | '));
      await ctx.close();
    } else {
      console.log('  (skipped: service worker registration is checked in Chromium)');
    }

    console.log('\n4. Other states of the card');
    {
      const { ctx, page, oneSignal } = await openSettings(browser, { state: 'denied' });
      if (ENGINE === 'chromium') {
        ok('notifications blocked in the browser -> clear instructions to unblock', await page.getByTestId('push-blocked').isVisible());
        ok('...and no OneSignal code loaded', oneSignal.length === 0);
      }
      await ctx.close();
    }
    {
      const { ctx, page } = await openSettings(browser, {
        state: 'none',
        strip: true,
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
      });
      ok('iPhone Safari tab -> steps to add the app to the Home Screen first', await page.getByTestId('push-ios').isVisible());
      ok('...no button that cannot work', (await page.getByRole('button', { name: 'Turn on notifications' }).count()) === 0);
      await ctx.close();
    }
    {
      const { ctx, page } = await openSettings(browser, { state: 'none', strip: true });
      ok('a browser with no push support -> says so plainly', await page.getByTestId('push-unsupported').isVisible());
      await ctx.close();
    }

    console.log('\n5. Signing out never gets stuck on notifications');
    if (ENGINE === 'chromium') {
      const { ctx, page } = await openSettings(browser, { state: 'granted' });
      await sleep(1500); // let the app start OneSignal in the background, as it does for a device that has notifications on
      const t0 = Date.now();
      await page.getByRole('button', { name: 'Sign out' }).first().click();
      await page.waitForURL('**/login', { timeout: 15000 });
      const took = Date.now() - t0;
      ok(`sign out finished and reached the login page (${(took / 1000).toFixed(1)}s)`, took < 9000, `${took} ms`);
      const after = await page.request.get(`${BASE}/api/me`);
      ok('...and the session is really gone', after.status() === 401);
      await ctx.close();
    }

    console.log('\n6. Pages that must never talk to OneSignal');
    {
      const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
      await ctx.addInitScript(initScript('granted'));
      const page = await ctx.newPage();
      const hits = [];
      page.on('request', r => /onesignal\.com/i.test(r.url()) && hits.push(r.url()));
      await page.goto(`${BASE}/login`);
      await page.waitForLoadState('networkidle');
      await page.goto(`${BASE}/tv`);
      await page.waitForLoadState('networkidle');
      await sleep(1500);
      ok('the login page and the gym TV page load nothing from OneSignal', hits.length === 0, hits.join(', '));
      const policy = (await page.request.get(`${BASE}/tv`)).headers()['content-security-policy'] ?? '';
      ok("the TV page's policy does not allow OneSignal at all", !/onesignal/i.test(policy), policy);
      await ctx.close();
    }
  }
} finally {
  await browser.close().catch(() => {});
  await db.from('ath_users').delete().eq('id', userId);
  await db.from('ath_audit_log').delete().gte('created_at', startedAt);
  await db.from('ath_login_attempts').delete().gte('created_at', startedAt);
}

console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
