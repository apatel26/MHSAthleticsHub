#!/usr/bin/env node
/**
 * Real-browser test: drives a RUNNING copy of the app and the PREVIEW database with real key presses.
 *
 *   RESEND_API_KEY= npm run dev -- -p 3100      # terminal 1 (email off)
 *   npx playwright install chromium             # once (add webkit to also test Safari's engine)
 *   npm run test:browser                        # terminal 2   (ENGINE=webkit for Safari's engine)
 *
 * It checks the things a unit test cannot: typing in every kind of text box without losing focus (including while the page
 * refreshes underneath), the multi-exercise and left/right editor, per-TV settings, quotes per TV (no fallback), two-sided
 * TV display, the full-screen button, sign out, and how fast TV status updates. Everything it creates is deleted at the end.
 * It refuses to run against production.
 */
import { chromium, webkit } from 'playwright';
import { createClient } from '@supabase/supabase-js';
import bcrypt from 'bcryptjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { blindIndex, encryptField } from '../../scripts/admin-crypto.mjs';

process.loadEnvFile('.env.local');

const BASE = process.env.E2E_BASE ?? 'http://localhost:3100';
const ORIGIN = new URL(BASE).origin;
if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(ORIGIN)) throw new Error('The browser test only runs against localhost');
const ENGINE = process.env.ENGINE === 'webkit' ? 'webkit' : 'chromium';
const env = process.env;
if (env.PREVIEW_SUPABASE_URL === env.SUPABASE_URL) throw new Error('Refusing to run: preview and production URLs match');
const db = createClient(env.PREVIEW_SUPABASE_URL, env.PREVIEW_SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
const SHOTS = process.env.SHOTS_DIR ?? path.join(os.tmpdir(), 'mhs-hub-browser-test');
fs.mkdirSync(SHOTS, { recursive: true });

const startedAt = new Date(Date.now() - 2000).toISOString();
const stamp = Date.now().toString(36);
const username = `pw.ui.${stamp}`;
const password = 'ab12';
const email = `${username}@example.invalid`;
const tvName = `PW TV ${stamp}`;
const QA = `Quote Alpha ${stamp}`;
const QB = `Quote Beta ${stamp}`;
const created = { tvs: [], messages: [], userId: null };

let failed = 0;
const problems = [];
const ok = (name, cond, detail = '') => {
  if (!cond) failed++;
  console.log(`  ${cond ? '✓' : '✗'} ${name}${!cond && detail ? `  -> ${detail}` : ''}`);
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const todayChicago = () => {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const g = t => p.find(x => x.type === t).value;
  return `${g('year')}-${g('month')}-${g('day')}`;
};
const TODAY = todayChicago();

const { data: urow, error: uerr } = await db
  .from('ath_users')
  .insert({
    username_idx: blindIndex(username, 'username', env.BLIND_INDEX_SECRET),
    username_enc: encryptField(username, 'ath_users.username', env.ENCRYPTION_KEY),
    full_name_enc: encryptField('UI Tester', 'ath_users.full_name', env.ENCRYPTION_KEY),
    email_enc: encryptField(email, 'ath_users.email', env.ENCRYPTION_KEY),
    email_idx: blindIndex(email, 'email', env.BLIND_INDEX_SECRET),
    password_hash: await bcrypt.hash(password, 12),
    must_change_password: false,
    digest_enabled: false,
  })
  .select('id')
  .single();
if (uerr) throw new Error(uerr.message);
created.userId = urow.id;

const api = async (ctx, method, path, data) => {
  const res = await ctx.request.fetch(BASE + path, { method, data, headers: { Origin: ORIGIN } });
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* not json */
  }
  return { status: res.status(), json };
};

function watch(page, label) {
  page.on('console', m => {
    if (m.type() === 'error' || m.type() === 'warning') problems.push(`[${label}] console.${m.type()}: ${m.text().slice(0, 240)} @ ${page.url()}`);
  });
  page.on('pageerror', e => problems.push(`[${label}] pageerror: ${e.message.slice(0, 240)} @ ${page.url()}`));
}

/** Types like a person: real key presses, with a pause in the middle during which polling / re-renders happen. */
async function typeLive(page, loc, text, { delay = 18, pauseMs = 700 } = {}) {
  await loc.click();
  const cut = Math.floor(text.length / 2);
  await loc.pressSequentially(text.slice(0, cut), { delay });
  await page.waitForTimeout(pauseMs);
  await loc.pressSequentially(text.slice(cut), { delay });
}
async function expectTyped(label, loc, text) {
  const value = await loc.inputValue();
  const focused = await loc.evaluate(el => document.activeElement === el);
  ok(`${label}: every character arrived`, value === text, `got ${JSON.stringify(value)}`);
  ok(`${label}: the box kept focus while typing`, focused);
}
const settle = page => page.waitForLoadState('networkidle');

async function section(page, name, fn) {
  console.log(`\n${name}`);
  try {
    await fn();
  } catch (e) {
    failed++;
    console.log(`  ✗ ${name} crashed: ${String(e.message).split('\n')[0]}`);
    await page.screenshot({ path: `${SHOTS}${ENGINE}-FAIL-${name.replace(/\W+/g, '-')}.png` }).catch(() => {});
    // close any open dialog so the next section starts clean
    await page.keyboard.press('Escape').catch(() => {});
  }
}

const browser = await (ENGINE === 'webkit' ? webkit : chromium).launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, ignoreHTTPSErrors: true });
  const page = await ctx.newPage();
  watch(page, 'coach');

  // ── sign in with real keystrokes ───────────────────────────────────────────
  await page.goto(`${BASE}/login`);
  await settle(page);
  await page.locator('input[autocomplete="username"]').pressSequentially(username, { delay: 15 });
  await page.locator('input[autocomplete="current-password"]').pressSequentially(password, { delay: 15 });
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('**/dashboard**', { timeout: 20000 });

  // ── 1. Quotes: the exact bug the user reported ─────────────────────────────
  await section(page, '1. Typing in the quotes box (the reported glitch)', async () => {
    await page.goto(`${BASE}/dashboard/messages`);
    await settle(page);
    await page.locator('button.btn-primary').first().click();
    const dlg = page.getByRole('dialog');
    const text = dlg.locator('textarea');
    const longText = `He said "never quit", and I'm not quitting. It's 100% effort: every rep, every day!`;
    await typeLive(page, text, longText);
    await expectTyped('quote text', text, longText);
    const author = dlg.getByLabel('Who said it (optional)');
    await typeLive(page, author, `Coach O'Brien`);
    await expectTyped('author', author, `Coach O'Brien`);
    await page.waitForTimeout(1500); // idle for a moment: focus must still not move
    ok('still focused after sitting idle', await author.evaluate(el => document.activeElement === el));
    await dlg.getByRole('button', { name: 'Cancel' }).click();
    // now add the real test quote through the UI
    await page.locator('button.btn-primary').first().click();
    await typeLive(page, page.getByRole('dialog').locator('textarea'), QA);
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
    await page.getByRole('dialog').waitFor({ state: 'hidden', timeout: 10000 }); // closes only once the save has finished
    await page.locator('li, article, div').filter({ hasText: QA }).first().waitFor({ timeout: 10000 });
    const saved = await api(ctx, 'GET', '/api/messages');
    ok('a quote typed in the box is saved and listed', !!saved.json?.messages?.some(m => m.text === QA), JSON.stringify(saved.json).slice(0, 200));
  });

  // ── 2. People modal: typing + new password options ─────────────────────────
  await section(page, '2. Add a person (typing + password options)', async () => {
    await page.goto(`${BASE}/dashboard/users`);
    await settle(page);
    await page.locator('button.btn-primary').first().click();
    const dlg = page.getByRole('dialog');
    const name = dlg.getByLabel('Full name');
    await typeLive(page, name, 'Maria De La Cruz-Smith');
    await expectTyped('full name', name, 'Maria De La Cruz-Smith');
    const mail = dlg.locator('input[type="email"]');
    await typeLive(page, mail, 'maria.test@example.invalid');
    await expectTyped('email', mail, 'maria.test@example.invalid');
    const user = dlg.locator('input[autocapitalize="none"]').first();
    await user.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Backspace');
    ok('username can be cleared (no snapping back)', (await user.inputValue()) === '');
    await typeLive(page, user, 'Coach.Maria');
    ok('username is lower-cased as you type', (await user.inputValue()) === 'coach.maria', await user.inputValue());
    ok('"Issue temp password" and "Custom password" choices are offered', (await dlg.getByRole('button', { name: /Issue temp password/i }).count()) > 0 && (await dlg.getByRole('button', { name: /Custom password/i }).count()) > 0);
    await dlg.getByRole('button', { name: /Custom password/i }).click();
    const pw = dlg.locator('input[type="text"][autocomplete="off"]').first();
    await typeLive(page, pw, 'gym-rat-77');
    await expectTyped('custom password', pw, 'gym-rat-77');
    ok('"require a new password" checkbox is offered', (await dlg.getByText(/Require them to set a new password/i).count()) > 0);
    ok('"email this login" checkbox is offered', (await dlg.getByText(/Email this login/i).count()) > 0);
    const note = dlg.getByLabel('Note for them (optional)');
    await typeLive(page, note, `Ask Coach Smith if you're stuck`);
    await expectTyped('note', note, `Ask Coach Smith if you're stuck`);
    await dlg.getByRole('button', { name: 'Cancel' }).click();
  });

  // ── 3. Workout editor: typing, no type dropdown, many exercises, sides ─────
  await section(page, '3. Workout editor (typing, no dropdown, several exercises, left/right)', async () => {
    await page.goto(`${BASE}/dashboard/schedule`);
    await settle(page);
    await page.getByRole('button', { name: /Add workout/ }).first().click();
    let dlg = page.getByRole('dialog');
    const team = dlg.getByLabel('Team');
    await typeLive(page, team, `PW Team ${stamp}`);
    await expectTyped('team', team, `PW Team ${stamp}`);
    const title = dlg.getByLabel('Title');
    await typeLive(page, title, `Legs: "heavy" day`);
    await expectTyped('title', title, `Legs: "heavy" day`);
    const notes = dlg.getByLabel('Notes for coaches (optional)');
    await typeLive(page, notes, `Bring wraps. Don't skip warm-up!`);
    await expectTyped('coach notes', notes, `Bring wraps. Don't skip warm-up!`);

    // the old "what kind of block is this" dropdown is gone; the only selects are the exercise "Side" pickers
    const selects = await dlg.locator('select').evaluateAll(els => els.map(e => e.getAttribute('aria-label')));
    ok('no block-type dropdown (the label says what it is)', selects.every(l => l === 'Side'), JSON.stringify(selects));

    // Repeat box can be cleared and retyped
    await dlg.getByRole('button', { name: /Add repeat group/ }).click();
    const rep = dlg.getByLabel('Times to repeat').last();
    await rep.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Backspace');
    ok('"repeat" box can be emptied (does not snap back to 1)', (await rep.inputValue()) === '', await rep.inputValue());
    await page.keyboard.type('12', { delay: 40 });
    ok('"repeat" box takes a new number typed from scratch', (await rep.inputValue()) === '12', await rep.inputValue());
    await dlg.getByRole('button', { name: 'Cancel' }).click();

    // build a real workout: a block with three exercises on different sides
    await page.getByRole('button', { name: /Add workout/ }).first().click();
    dlg = page.getByRole('dialog');
    await dlg.getByLabel('Team').pressSequentially(`PW Team ${stamp}`, { delay: 8 });
    await dlg.getByLabel('Title').pressSequentially('Lower body', { delay: 8 });
    await dlg.getByRole('button', { name: /^Add block$|Add block/ }).first().click();
    const label = dlg.getByPlaceholder(/Name this block/).last();
    await typeLive(page, label, 'Station 1');
    await expectTyped('block label', label, 'Station 1');
    const ex = () => dlg.getByLabel('Exercise', { exact: true });
    const reps = () => dlg.getByLabel('Reps', { exact: true });
    const sides = () => dlg.getByLabel('Side', { exact: true });
    await dlg.getByRole('button', { name: 'Add exercise' }).last().click();
    await dlg.getByRole('button', { name: 'Add exercise' }).last().click();
    const n = await ex().count();
    await typeLive(page, ex().nth(n - 3), 'Back Squat');
    await typeLive(page, reps().nth(n - 3), '5 x 5');
    await typeLive(page, ex().nth(n - 2), 'Single-leg RDL');
    await typeLive(page, reps().nth(n - 2), '8 each');
    await typeLive(page, ex().nth(n - 1), 'Split squat');
    await typeLive(page, reps().nth(n - 1), '8 each');
    const opts = await sides().nth(n - 1).locator('option').allTextContents();
    ok('side choices are "N/A (both sides)", "Left side", "Right side"', JSON.stringify(opts) === JSON.stringify(['N/A (both sides)', 'Left side', 'Right side']), JSON.stringify(opts));
    ok('side defaults to N/A (both sides)', (await sides().nth(n - 3).inputValue()) === 'both');
    await sides().nth(n - 2).selectOption('left');
    await sides().nth(n - 1).selectOption('right');
    await page.screenshot({ path: `${SHOTS}${ENGINE}-editor.png` });
    await dlg.getByRole('button', { name: 'Add workout' }).last().click();
    await dlg.waitFor({ state: 'hidden', timeout: 10000 });
    const list = await api(ctx, 'GET', `/api/sessions?date=${TODAY}`);
    const mine = list.json?.sessions?.find(s => s.team === `PW Team ${stamp}`);
    const flat = JSON.stringify(mine?.plan ?? []);
    const found = [...flat.matchAll(/"exercises":(\[[^\]]*\])/g)].map(m => JSON.parse(m[1])).find(a => a.some(e => e.name === 'Back Squat'));
    ok('the saved workout holds all three exercises with their sides', !!found && found.length === 3 && found[0].side === 'both' && found[1].side === 'left' && found[2].side === 'right', flat.slice(0, 400));
    ok('the block took its kind from its label (no dropdown)', /"label":"Station 1"/.test(flat));
  });

  // ── TV setup via the API (quotes, TV, a two-sided workout) ─────────────────
  const qb = await api(ctx, 'POST', '/api/messages', { kind: 'quote', text: QB, author: '' });
  const mgot = await api(ctx, 'GET', '/api/messages');
  const idA = mgot.json?.messages?.find(m => m.text === QA)?.id;
  const idB = qb.json?.message?.id ?? mgot.json?.messages?.find(m => m.text === QB)?.id;
  for (const id of [idA, idB]) if (id) created.messages.push(id);
  const mk = await api(ctx, 'POST', '/api/tvs', { name: tvName });
  const tvId = mk.json?.tv?.id;
  const pin = mk.json?.pin;
  if (tvId) created.tvs.push(tvId);
  const blk = (id, kind, seconds, extra = {}) => ({ type: 'block', id, label: '', kind, seconds, ...extra });
  const wk = await api(ctx, 'POST', '/api/sessions', {
    date: TODAY,
    startTime: '15:30',
    team: `PW Display ${stamp}`,
    title: 'Two-sided test',
    notes: '',
    plan: [
      blk('b1', 'prep', 600, { label: 'Get ready' }),
      blk('b2', 'work', 600, { exercises: [{ name: 'Back Squat', reps: '5 x 5', side: 'both' }, { name: 'Single-leg RDL', reps: '8 each', side: 'left' }, { name: 'Split squat', reps: '8 each', side: 'right' }] }),
    ],
  });
  const sid = wk.json?.session?.id;
  ok('test data created (TV, quotes, workout)', !!tvId && !!pin && !!idA && !!idB && !!sid, JSON.stringify({ tvId: !!tvId, pin: !!pin, idA: !!idA, idB: !!idB, sid: !!sid, mk: mk.status, wk: wk.status, got: mgot.status, list: JSON.stringify(mgot.json).slice(0, 400) }));

  // ── 4. TV settings modal while the TVs page keeps refreshing ───────────────
  await section(page, '4. TV settings box keeps up with typing while the page refreshes', async () => {
    await page.goto(`${BASE}/dashboard/tvs`);
    await settle(page);
    const row = page.getByText(tvName).first().locator('xpath=ancestor::*[.//button[contains(., "Customize")]][1]');
    await row.getByRole('button', { name: /Customize/ }).click();
    const dlg = page.getByRole('dialog');
    await dlg.getByLabel('Left side name').waitFor({ timeout: 10000 });
    const left = dlg.getByLabel('Left side name');
    await left.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Backspace');
    ok('side name can be emptied while typing (does not snap back)', (await left.inputValue()) === '', await left.inputValue());
    // a long pause in the middle: the TVs page refreshes itself every 3 seconds underneath this dialog
    await typeLive(page, left, 'North Wall', { pauseMs: 3600 });
    await expectTyped('side name (across a page refresh)', left, 'North Wall');
    await page.screenshot({ path: `${SHOTS}${ENGINE}-tv-settings.png` });
    await dlg.getByRole('button', { name: /^Save/ }).click();
    await dlg.waitFor({ state: 'hidden', timeout: 10000 });
    const got = await api(ctx, 'GET', `/api/tvs/${tvId}/settings`);
    ok('the typed name was saved', got.json?.settings?.sideNames?.left === 'North Wall', JSON.stringify(got.json?.settings?.sideNames));
    // blank name -> default on save
    const row2 = page.getByText(tvName).first().locator('xpath=ancestor::*[.//button[contains(., "Customize")]][1]');
    await row2.getByRole('button', { name: /Customize/ }).click();
    const left2 = page.getByRole('dialog').getByLabel('Left side name');
    await left2.waitFor({ timeout: 10000 });
    await left2.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Backspace');
    await page.getByRole('dialog').getByRole('button', { name: /^Save/ }).click();
    await page.getByRole('dialog').waitFor({ state: 'hidden', timeout: 10000 });
    const got2 = await api(ctx, 'GET', `/api/tvs/${tvId}/settings`);
    ok('a blank side name goes back to "Left side" when saved', got2.json?.settings?.sideNames?.left === 'Left side', JSON.stringify(got2.json?.settings?.sideNames));
  });

  // ── 5. The TV itself ──────────────────────────────────────────────────────
  const tvCtx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, ignoreHTTPSErrors: true });
  const tvPage = await tvCtx.newPage();
  watch(tvPage, 'tv');
  let pairedAt = 0;
  await section(tvPage, '5. TV: pairing and status', async () => {
    await tvPage.goto(`${BASE}/tv`);
    await settle(tvPage);
    await tvPage.getByLabel('Pairing PIN').pressSequentially(pin, { delay: 25 });
    await tvPage.getByRole('button', { name: /pair|connect|continue|start/i }).first().click();
    pairedAt = Date.now();
    await tvPage.getByLabel('Pairing PIN').waitFor({ state: 'detached', timeout: 15000 });
    ok('TV pairs with the PIN', true);
    // coach page: the TV shows as Online quickly
    await page.goto(`${BASE}/dashboard/tvs`);
    await settle(page);
    const row = page.getByText(tvName).first().locator('xpath=ancestor::*[.//button[contains(., "Customize")]][1]');
    await row.getByText('Online', { exact: true }).waitFor({ timeout: 12000 });
    ok(`the TVs page shows it Online within ${Math.round((Date.now() - pairedAt) / 1000)}s of pairing`, Date.now() - pairedAt < 12000);
  });

  const tvText = async () => (await tvPage.locator('body').innerText()).replace(/\s+/g, ' ');
  const setSettings = async patch => {
    const cur = (await api(ctx, 'GET', `/api/tvs/${tvId}/settings`)).json.settings;
    const next = { ...cur, ...patch };
    const r = await api(ctx, 'PUT', `/api/tvs/${tvId}/settings`, next);
    if (r.status !== 200) throw new Error(`settings save failed ${r.status} ${JSON.stringify(r.json)}`);
    return next;
  };
  const waitText = async (pred, ms = 9000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (pred(await tvText())) return true;
      await sleep(400);
    }
    return false;
  };

  await section(tvPage, '6. TV idle screen: quotes are a per-TV choice, with no built-in fallback', async () => {
    await setSettings({ idle: { ...(await api(ctx, 'GET', `/api/tvs/${tvId}/settings`)).json.settings.idle, showQuotes: true, quoteIds: [idA] } });
    ok('only the chosen quote shows', await waitText(t => t.includes(QA)));
    await sleep(3500);
    ok('the other quote never shows', !(await tvText()).includes(QB));
    await setSettings({ idle: { ...(await api(ctx, 'GET', `/api/tvs/${tvId}/settings`)).json.settings.idle, quoteIds: [] } });
    ok('choosing none shows none', await waitText(t => !t.includes(QA) && !t.includes(QB)));
    await setSettings({ idle: { ...(await api(ctx, 'GET', `/api/tvs/${tvId}/settings`)).json.settings.idle, quoteIds: null, showQuotes: false } });
    await sleep(3500);
    const t = await tvText();
    ok('quotes switched off shows no quote at all', !t.includes(QA) && !t.includes(QB));
    await sleep(1000);
    await tvPage.screenshot({ path: `${SHOTS}${ENGINE}-tv-idle-no-quotes.png` });
    await setSettings({ idle: { ...(await api(ctx, 'GET', `/api/tvs/${tvId}/settings`)).json.settings.idle, quoteIds: null, showQuotes: true } });
    ok('with "all active ones", quotes come back', await waitText(x => x.includes(QA) || x.includes(QB)));
  });

  await section(tvPage, '7. TV workout screen: two sides, one side, names', async () => {
    const start = await api(ctx, 'POST', `/api/tvs/${tvId}/command`, { type: 'start', sessionId: sid });
    ok('workout starts on the TV from the coach', start.status === 200, JSON.stringify(start.json).slice(0, 200));
    ok('TV shows the countdown screen', await waitText(t => /Get ready/i.test(t)));
    await api(ctx, 'POST', `/api/tvs/${tvId}/command`, { type: 'next' });
    ok('next block shows the exercises', await waitText(t => t.includes('Back Squat')));
    await setSettings({ side: 'both', sideNames: { left: 'North', right: 'South' } });
    await waitText(t => /north/i.test(t) && /south/i.test(t));
    const both = await tvText();
    ok('both sides: two titled columns (North / South)', /north/i.test(both) && /south/i.test(both));
    ok('both sides: the left-only and right-only exercises both show', both.includes('Single-leg RDL') && both.includes('Split squat'));
    const pos = async name => (await tvPage.getByText(name, { exact: true }).first().boundingBox())?.x ?? -1;
    ok('left-side exercise is left of the right-side exercise', (await pos('Single-leg RDL')) < (await pos('Split squat')));
    ok('the shared exercise appears under both sides', (await tvPage.getByText('Back Squat', { exact: true }).count()) === 2);
    await sleep(1000); // let the fade-in finish
    await tvPage.screenshot({ path: `${SHOTS}${ENGINE}-tv-two-sides.png` });
    await setSettings({ side: 'left' });
    ok('left-side TV hides the right-side exercise', await waitText(t => t.includes('Single-leg RDL') && !t.includes('Split squat')));
    await sleep(1000);
    await tvPage.screenshot({ path: `${SHOTS}${ENGINE}-tv-left.png` });
    await setSettings({ side: 'right' });
    ok('right-side TV hides the left-side exercise', await waitText(t => t.includes('Split squat') && !t.includes('Single-leg RDL')));
    await setSettings({ side: 'both' });
  });

  await section(tvPage, '8. Full screen button', async () => {
    const supported = await tvPage.evaluate(() => !!document.documentElement.requestFullscreen);
    const btn = tvPage.getByRole('button', { name: 'Full screen' });
    ok('a Full screen button is on the TV screen', await btn.isVisible());
    if (!supported) {
      console.log('  - this browser engine has no Fullscreen API in headless mode; skipping the click-through');
      return;
    }
    await btn.click();
    await tvPage.waitForTimeout(600);
    const isFull = await tvPage.evaluate(() => !!document.fullscreenElement);
    ok('clicking it goes full screen', isFull);
    ok('the button goes away while full screen', (await btn.count()) === 0 || !(await btn.isVisible()));
    await tvPage.evaluate(() => document.exitFullscreen()); // same effect as pressing Esc
    await tvPage.waitForTimeout(600);
    ok('leaving full screen (Esc) brings the button back', await btn.isVisible());
    await setSettings({ controls: { ...(await api(ctx, 'GET', `/api/tvs/${tvId}/settings`)).json.settings.controls, showFullscreenButton: false } });
    await tvPage.waitForTimeout(3500);
    ok('the button can be turned off per TV', (await btn.count()) === 0 || !(await btn.isVisible()));
  });

  await section(page, '8b. Sound: volume slider on the phone, TV beeps when it changes, Test sound button', async () => {
    // Count every beep the page starts (each beep is one oscillator), so we can prove the TV and the dialog really sound.
    const patchBeeps = p =>
      p.evaluate(() => {
        if (window.__beepsPatched) return;
        window.__beepsPatched = true;
        window.__beeps = [];
        const orig = OscillatorNode.prototype.start;
        OscillatorNode.prototype.start = function (...a) {
          window.__beeps.push({ type: this.type, freq: this.frequency.value });
          return orig.apply(this, a);
        };
      });
    const beeps = p => p.evaluate(() => window.__beeps ?? []);
    const resetBeeps = p => p.evaluate(() => void (window.__beeps = []));

    // The workout from section 7 is still running on the TV and would beep by itself: stop it first.
    await api(ctx, 'POST', `/api/tvs/${tvId}/command`, { type: 'stop' });
    await waitText(t => !/Back Squat/.test(t), 8000);
    await patchBeeps(tvPage);
    await tvPage.keyboard.press('Shift'); // the one key press that unlocks sound on a TV
    await sleep(1500);
    await resetBeeps(tvPage);

    await page.goto(`${BASE}/dashboard/control?tv=${tvId}`);
    await settle(page);
    const slider = page.getByLabel('TV volume');
    await slider.waitFor({ timeout: 12000 });
    const startVol = (await api(ctx, 'GET', `/api/tvs/${tvId}/settings`)).json.settings.sound.volume;
    ok('the phone remote has a TV volume slider showing the TV\'s current volume', (await slider.inputValue()) === String(startVol), `${await slider.inputValue()} vs ${startVol}`);

    await slider.focus();
    for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowLeft'); // 100 -> 40 in steps of 5, like dragging
    ok('the slider moves as you drag it', (await slider.inputValue()) === String(startVol - 60), await slider.inputValue());
    let saved = null;
    for (let i = 0; i < 30 && saved !== startVol - 60; i++) {
      await sleep(250);
      saved = (await api(ctx, 'GET', `/api/tvs/${tvId}/settings`)).json.settings.sound.volume;
    }
    ok('the new volume is saved a moment after you let go', saved === startVol - 60, String(saved));

    let got = [];
    for (let i = 0; i < 40 && got.length < 1; i++) {
      await sleep(250);
      got = await beeps(tvPage);
    }
    ok('the TV beeps when the volume changes', got.length >= 1, JSON.stringify(got));
    ok('...with the loud square-wave beep', got.every(b => b.type === 'square' && b.freq >= 1000), JSON.stringify(got));
    await sleep(3500);
    ok('...and only once (not on every refresh)', (await beeps(tvPage)).length === got.length, JSON.stringify(await beeps(tvPage)));
    ok('the slider does not jump back after saving', (await slider.inputValue()) === String(startVol - 60), await slider.inputValue());

    // Sound switched off for the TV: the slider says so, and the TV stays quiet.
    await setSettings({ sound: { ...(await api(ctx, 'GET', `/api/tvs/${tvId}/settings`)).json.settings.sound, enabled: false } });
    await page.reload();
    await settle(page);
    ok('with sound off the remote says so', await page.getByText(/Sound is turned off for this TV/).isVisible());
    await setSettings({ sound: { ...(await api(ctx, 'GET', `/api/tvs/${tvId}/settings`)).json.settings.sound, enabled: true } });

    // Customize dialog: the Test sound button plays the double beep and the end tone on this device.
    await page.goto(`${BASE}/dashboard/tvs`);
    await settle(page);
    const row = page.getByText(tvName).first().locator('xpath=ancestor::*[.//button[contains(., "Customize")]][1]');
    await row.getByRole('button', { name: /Customize/ }).click();
    const dlg = page.getByRole('dialog');
    await dlg.getByRole('button', { name: /Test sound/ }).waitFor({ timeout: 10000 });
    await patchBeeps(page);
    await resetBeeps(page);
    await dlg.getByRole('button', { name: /Test sound/ }).click();
    await sleep(1200);
    const test = await beeps(page);
    ok('Test sound plays the double beep and the end tone (3 beeps)', test.length === 3, JSON.stringify(test));
    await page.keyboard.press('Escape');
    await dlg.waitFor({ state: 'hidden', timeout: 10000 }).catch(() => {});

    await api(ctx, 'PATCH', `/api/tvs/${tvId}/settings`, { volume: 100 });
  });

  await section(page, '9. Sign out', async () => {
    await page.goto(`${BASE}/dashboard`);
    await settle(page);
    await page.getByRole('button', { name: 'Sign out' }).first().click();
    await page.waitForURL('**/login**', { timeout: 15000 });
    await page.goto(`${BASE}/dashboard`);
    ok('after clicking Sign out the dashboard is closed', new URL(page.url()).pathname === '/login', page.url());
  });

  // coach signed out above; sign back in to check status refresh speed
  await section(page, '10. TV status goes Offline quickly', async () => {
    await page.locator('input[autocomplete="username"]').pressSequentially(username, { delay: 10 });
    await page.locator('input[autocomplete="current-password"]').pressSequentially(password, { delay: 10 });
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL('**/dashboard**', { timeout: 20000 });
    await page.goto(`${BASE}/dashboard/tvs`);
    await settle(page);
    const row = page.getByText(tvName).first().locator('xpath=ancestor::*[.//button[contains(., "Customize")]][1]');
    await row.getByText('Online', { exact: true }).waitFor({ timeout: 12000 });
    const t0 = Date.now();
    await tvCtx.close(); // unplug the TV
    await row.getByText('Offline', { exact: true }).waitFor({ timeout: 40000 });
    const secs = (Date.now() - t0) / 1000;
    ok(`the TVs page notices the TV is gone in ${secs.toFixed(0)}s (limit 25s)`, secs <= 25);
  });

  await ctx.close();
} finally {
  await browser.close().catch(() => {});
  try {
    if (created.tvs.length) await db.from('ath_tvs').delete().in('id', created.tvs);
    await db.from('ath_team_sessions').delete().eq('created_by', created.userId);
    if (created.messages.length) await db.from('ath_messages').delete().in('id', created.messages);
    await db.from('ath_users').delete().eq('id', created.userId);
    await db.from('ath_audit_log').delete().gte('created_at', startedAt);
    await db.from('ath_login_attempts').delete().gte('created_at', startedAt);
    console.log('\nCleaned up all test data.');
  } catch (e) {
    console.error('\nCLEANUP FAILED (remove pw.* rows by hand):', e.message);
  }
}

const noise = problems.filter(p => !/favicon|Download the React DevTools/i.test(p));
if (noise.length) {
  console.log(`\nBrowser console problems (${noise.length}):`);
  for (const p of [...new Set(noise)].slice(0, 12)) console.log('  - ' + p);
}
console.log(`\nScreenshots: ${SHOTS}`);
console.log(failed ? `\n${failed} FAILED (${ENGINE})` : `\nall passed (${ENGINE})`);
process.exit(failed ? 1 : 0);
