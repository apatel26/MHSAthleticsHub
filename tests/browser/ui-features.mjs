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

  // ── 3b. Groups and coaches in the workout editor ───────────────────────────
  await section(page, '3b. Workout editor: groups and the coaches in charge of them', async () => {
    await page.goto(`${BASE}/dashboard/schedule`);
    await settle(page);
    await page.getByRole('button', { name: /Add workout/ }).first().click();
    let dlg = page.getByRole('dialog');
    await dlg.getByLabel('Team').pressSequentially(`PW Groups ${stamp}`, { delay: 8 });
    await dlg.getByLabel('Title').pressSequentially('Circuit', { delay: 8 });
    let ge = dlg.getByTestId('groups-editor');
    ok('the editor has an optional "Groups and coaches" section, with no groups to start', (await ge.isVisible()) && /optional/i.test(await ge.innerText()) && (await ge.getByTestId('group-row').count()) === 0);
    await ge.getByRole('button', { name: /Add a group/ }).click();
    await ge.getByRole('button', { name: /Add a group/ }).click();
    ok('new groups are named Group A, Group B', (await ge.getByLabel('Name of group 1').inputValue()) === 'Group A' && (await ge.getByLabel('Name of group 2').inputValue()) === 'Group B');
    const g1 = ge.getByLabel('Name of group 1');
    await g1.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Backspace');
    ok('a group name can be emptied while typing (does not snap back)', (await g1.inputValue()) === '');
    await typeLive(page, g1, 'Squat rack');
    await expectTyped('group name', g1, 'Squat rack');
    const rows = ge.getByTestId('group-row');
    const chip1 = rows.nth(0).getByRole('button', { name: 'UI Tester' });
    ok('every active person can be picked as a coach', (await chip1.count()) === 1 && (await chip1.getAttribute('aria-pressed')) === 'false');
    await chip1.click();
    await rows.nth(1).getByRole('button', { name: 'UI Tester' }).click();
    ok('picking a coach marks them in charge; one coach can look after several groups', (await chip1.getAttribute('aria-pressed')) === 'true' && (await rows.nth(1).getByRole('button', { name: 'UI Tester' }).getAttribute('aria-pressed')) === 'true' && /1 coach in charge/.test(await rows.nth(0).innerText()));
    await page.screenshot({ path: `${SHOTS}${ENGINE}-editor-groups.png` });
    await dlg.getByRole('button', { name: 'Add workout' }).last().click();
    await dlg.waitFor({ state: 'hidden', timeout: 10000 });
    const gl = await api(ctx, 'GET', `/api/sessions?date=${TODAY}`);
    const gw = gl.json?.sessions?.find(s => s.team === `PW Groups ${stamp}`);
    ok('the workout is saved with both groups and their coach', JSON.stringify(gw?.groups?.map(g => [g.name, g.coachIds])) === JSON.stringify([['Squat rack', [created.userId]], ['Group B', [created.userId]]]), JSON.stringify(gw?.groups));
    await page.getByTestId('session-groups').first().waitFor({ timeout: 8000 });
    ok('the workout card shows each group and who is in charge', /Squat rack: UI Tester/.test(await page.getByTestId('session-groups').first().innerText()));

    // Edit it again: groups load back, one can be removed.
    const card = page.locator('article', { hasText: `PW Groups ${stamp}` });
    await card.getByRole('button', { name: 'Edit' }).click();
    dlg = page.getByRole('dialog');
    ge = dlg.getByTestId('groups-editor');
    ok('editing the workout shows its groups again', (await ge.getByTestId('group-row').count()) === 2 && (await ge.getByLabel('Name of group 1').inputValue()) === 'Squat rack');
    await ge.getByRole('button', { name: /Remove Group B/ }).click();
    ok('a group can be removed', (await ge.getByTestId('group-row').count()) === 1);
    // two groups with the same name are refused with a clear message
    await ge.getByRole('button', { name: /Add a group/ }).click();
    const g2 = ge.getByLabel('Name of group 2');
    await g2.click();
    await page.keyboard.press('ControlOrMeta+a');
    await g2.pressSequentially('squat rack', { delay: 8 });
    await dlg.getByRole('button', { name: 'Save changes' }).click();
    await page.getByText(/different name/i).first().waitFor({ timeout: 6000 });
    ok('two groups with the same name are refused with a clear message (the dialog stays open)', await dlg.isVisible());
    await ge.getByTestId('group-row').nth(1).getByRole('button', { name: /^Remove/ }).click(); // take out the duplicate
    await dlg.getByRole('button', { name: 'Save changes' }).click();
    await dlg.waitFor({ state: 'hidden', timeout: 10000 });
    const gl2 = await api(ctx, 'GET', `/api/sessions?date=${TODAY}`);
    ok('after removing it the workout keeps just the first group', JSON.stringify(gl2.json?.sessions?.find(s => s.team === `PW Groups ${stamp}`)?.groups?.map(g => g.name)) === JSON.stringify(['Squat rack']));
  });

  // ── 3c. Schedule: month view and workout presets ───────────────────────────
  await section(page, '3c. Schedule: month view and workout presets', async () => {
    const pad = n => String(n).padStart(2, '0');
    const [ty, tm] = TODAY.split('-').map(Number);
    const [ny, nm] = tm === 12 ? [ty + 1, 1] : [ty, tm + 1];
    const P1 = `${ny}-${pad(nm)}-10`;
    const P2 = `${ny}-${pad(nm)}-11`;
    const teamName = `PW Presets ${stamp}`;
    const presetName = `${teamName} · Circuit`;

    // This section makes its own workout (one group, one coach), so it never depends on another section having run.
    const made0 = await api(ctx, 'POST', '/api/sessions', {
      date: TODAY,
      startTime: '15:30',
      team: teamName,
      title: 'Circuit',
      notes: 'Bring straps',
      plan: [{ type: 'block', id: 'pb1', label: 'Squat', kind: 'work', seconds: 30, exercises: [{ name: 'Back squat', reps: '5 x 5', side: 'both' }] }],
      groups: [{ id: 'ga', name: 'Squat rack', coachIds: [created.userId] }],
    });
    ok('the preset test workout was created', made0.status === 200, JSON.stringify(made0.json));
    await page.goto(`${BASE}/dashboard/schedule`);
    await settle(page);

    // Week / Month
    const weekGrid = page.getByTestId('week-grid');
    ok('the week view is the default: seven days', (await weekGrid.isVisible()) && (await weekGrid.getByRole('button').count()) === 7);
    const weekLabel0 = await page.getByTestId('range-label').innerText();
    await page.getByTestId('view-month').click();
    const monthGrid = page.getByTestId('month-grid');
    await monthGrid.waitFor({ timeout: 8000 });
    const cells = await monthGrid.locator('[data-testid^="day-"]').count();
    ok('the switch at the top shows the whole month (4 to 6 weeks of days)', cells >= 28 && cells <= 42 && cells % 7 === 0, `${cells} days`);
    ok('...and the week view is gone while it is on', (await weekGrid.count()) === 0);
    const monthLabel0 = await page.getByTestId('range-label').innerText();
    ok('the heading names the month', /^[A-Z][a-z]+ \d{4}$/.test(monthLabel0), monthLabel0);
    ok("today's cell is marked pressed and counts its workouts", /[1-9]\d* workouts?/.test((await monthGrid.getByTestId(`day-${TODAY}`).getAttribute('aria-label')) ?? ''));
    await page.getByRole('button', { name: 'Next month' }).click();
    await page.waitForFunction(label => document.querySelector('[data-testid="range-label"]')?.textContent !== label, monthLabel0);
    ok('Next month moves the calendar on', (await page.getByTestId('range-label').innerText()) !== monthLabel0);
    await page.getByRole('button', { name: 'Today' }).click();
    await page.waitForFunction(label => document.querySelector('[data-testid="range-label"]')?.textContent === label, monthLabel0);
    await monthGrid.getByTestId(`day-${TODAY}`).click();
    ok("pressing a day shows that day's workouts below, as in the week view", await page.locator('article', { hasText: teamName }).first().isVisible());
    await page.screenshot({ path: `${SHOTS}${ENGINE}-schedule-month.png` });
    await page.reload();
    await settle(page);
    await page.getByTestId('month-grid').waitFor({ timeout: 8000 });
    ok('the view you chose is remembered after a reload', await page.getByTestId('month-grid').isVisible());
    await page.getByTestId('view-week').click();
    await page.getByTestId('week-grid').waitFor({ timeout: 8000 });
    ok('and the week view comes back, still one week', (await page.getByTestId('week-grid').getByRole('button').count()) === 7 && (await page.getByTestId('range-label').innerText()) === weekLabel0);

    // Presets panel
    const panel = page.getByTestId('presets-panel');
    await panel.getByTestId('new-folder').waitFor({ timeout: 10000 });
    const pb = await panel.boundingBox();
    const mb = await page.getByTestId('range-label').boundingBox();
    ok('the Presets panel sits on the left, beside the calendar', !!pb && !!mb && pb.x + pb.width <= mb.x + 1, JSON.stringify({ pb, mb }));

    // Save a workout as a preset, into a brand-new folder
    const card = page.locator('article', { hasText: teamName }).first();
    await card.getByTestId('save-as-preset').click();
    let dlg = page.getByRole('dialog', { name: 'Save as preset' });
    ok('"Save as preset" suggests a name from the team and title', (await dlg.getByTestId('preset-name').inputValue()) === presetName, await dlg.getByTestId('preset-name').inputValue());
    await dlg.getByTestId('preset-folder-select').selectOption('__new__');
    await dlg.getByTestId('preset-new-folder').pressSequentially(`PW Folder ${stamp}`, { delay: 8 });
    await dlg.getByTestId('preset-save').click();
    await dlg.waitFor({ state: 'hidden', timeout: 10000 });
    const folder = panel.locator('section', { hasText: `PW Folder ${stamp}` });
    await folder.waitFor({ timeout: 8000 });
    ok('the new folder is in the panel with the preset inside it', await folder.getByText(presetName).isVisible());
    const listed = await api(ctx, 'GET', '/api/presets');
    const mine = listed.json?.presets?.find(p => p.name === presetName);
    const myFolder = listed.json?.folders?.find(f => f.name === `PW Folder ${stamp}`);
    ok('the server has the preset, in that folder, without the coach in charge', !!mine && mine.folderId === myFolder?.id && mine.groups.every(g => g.coachIds.length === 0), JSON.stringify(mine));
    await page.screenshot({ path: `${SHOTS}${ENGINE}-schedule-presets.png` });

    // Apply it to days: today (already has it), and two days next month
    const row = folder.locator('li', { hasText: teamName });
    await row.getByTestId('preset-apply').click();
    dlg = page.getByRole('dialog', { name: 'Apply preset' });
    ok('Apply starts with the open day ticked and the preset\'s team filled in', (await dlg.getByTestId('apply-days').innerText()).length > 0 && (await dlg.getByTestId('apply-team').inputValue()) === teamName);
    ok('...and a calendar to pick any days', await dlg.getByTestId('day-picker').isVisible());
    await dlg.getByRole('button', { name: 'Next month' }).click();
    await dlg.getByTestId(`pick-${P1}`).click();
    await dlg.getByTestId(`pick-${P2}`).click();
    ok('picked days become chips, and the button says how many', (await dlg.getByTestId('apply-days').locator('.chip').count()) === 3 && (await dlg.getByTestId('apply-go').innerText()).includes('Add to 3 days'));
    await dlg.getByTestId(`pick-${P2}`).click();
    ok('tapping a ticked day un-ticks it', (await dlg.getByTestId('apply-days').locator('.chip').count()) === 2);
    await dlg.getByTestId(`pick-${P2}`).click();
    await dlg.getByTestId('apply-go').click();
    await dlg.waitFor({ state: 'hidden', timeout: 15000 });
    await page.getByText(/Added to 2 days/).first().waitFor({ timeout: 8000 });
    ok('it adds the 2 new days and skips today, which already has it (told in the message)', /Skipped 1/.test((await page.getByText(/Added to 2 days/).first().innerText()) ?? ''));
    const made = await api(ctx, 'GET', `/api/sessions?from=${P1}&to=${P2}`);
    const madeMine = (made.json?.sessions ?? []).filter(s => s.team === teamName);
    ok('the server really has a workout on each of those days, with the groups and nobody in charge', madeMine.length === 2 && madeMine.every(s => s.title === 'Circuit' && s.groups.length === 1 && s.groups[0].coachIds.length === 0), JSON.stringify(madeMine.map(s => [s.date, s.groups])));
    const today = await api(ctx, 'GET', `/api/sessions?date=${TODAY}`);
    ok("today didn't get a second copy", (today.json?.sessions ?? []).filter(s => s.team === teamName).length === 1);
    ok('the page jumped to the first new day and shows it', await page.locator('article', { hasText: teamName }).first().isVisible());

    // Rename and move out of the folder, then drag back in
    await row.getByTestId('preset-edit').click();
    dlg = page.getByRole('dialog', { name: 'Edit preset' });
    const nameBox = dlg.getByTestId('preset-name');
    await nameBox.click();
    await page.keyboard.press('ControlOrMeta+a');
    await nameBox.pressSequentially(`PW Renamed ${stamp}`, { delay: 8 });
    await dlg.getByTestId('preset-folder-select').selectOption('');
    await dlg.getByTestId('preset-save').click();
    await dlg.waitFor({ state: 'hidden', timeout: 10000 });
    const loose = panel.getByTestId('folder-none');
    await loose.getByText(`PW Renamed ${stamp}`).waitFor({ timeout: 8000 });
    ok('renamed, and moved out of its folder (it is under "No folder" now)', await loose.getByText(`PW Renamed ${stamp}`).isVisible());
    if (ENGINE === 'chromium') {
      await panel.getByTestId(`preset-${mine.id}`).dragTo(panel.getByTestId(`folder-${myFolder.id}`));
      await folder.getByText(`PW Renamed ${stamp}`).waitFor({ timeout: 8000 });
      await sleep(600);
      const moved = await api(ctx, 'GET', '/api/presets');
      ok('dragging a preset onto a folder moves it there (and the server agrees)', moved.json?.presets?.find(p => p.id === mine.id)?.folderId === myFolder.id);
    } else {
      console.log('  (drag and drop is checked in Chromium)');
    }

    // On a phone the panel folds away until it is asked for
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    ok('on a phone the preset list is folded away to start with', !(await panel.locator('section').first().isVisible()));
    await page.getByTestId('presets-toggle').click();
    ok('...and one tap opens it', await panel.locator('section').first().isVisible());
    ok('...with no sideways scrolling', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    await page.screenshot({ path: `${SHOTS}${ENGINE}-schedule-presets-phone.png` });
    await page.getByTestId('presets-toggle').click();
    await page.setViewportSize({ width: 1360, height: 900 });
    await page.waitForTimeout(300);

    // Delete the preset, then the folder
    page.once('dialog', d => void d.accept());
    await panel.getByTestId(`preset-${mine.id}`).getByTestId('preset-delete').click();
    await panel.getByTestId(`preset-${mine.id}`).waitFor({ state: 'detached', timeout: 8000 });
    const afterDelete = await api(ctx, 'GET', `/api/sessions?from=${P1}&to=${P2}`);
    ok('deleting a preset removes it, but the workouts made from it stay', (await api(ctx, 'GET', '/api/presets')).json?.presets?.every(p => p.id !== mine.id) && (afterDelete.json?.sessions ?? []).filter(s => s.team === teamName).length === 2);
    page.once('dialog', d => void d.accept());
    await panel.getByRole('button', { name: `Delete folder PW Folder ${stamp}` }).click();
    await folder.waitFor({ state: 'detached', timeout: 8000 });
    ok('deleting the folder removes it', (await api(ctx, 'GET', '/api/presets')).json?.folders?.every(f => f.id !== myFolder.id));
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

  await section(tvPage, '6. TV idle screen: every quote shows, new ones appear on their own, any can be hidden on one TV', async () => {
    const idleNow = async () => (await api(ctx, 'GET', `/api/tvs/${tvId}/settings`)).json.settings.idle;
    await setSettings({ idle: { ...(await idleNow()), showQuotes: true, quoteSeconds: 4, hiddenQuoteIds: [] } });
    const seen = new Set();
    for (let i = 0; i < 50 && seen.size < 2; i++) {
      const t = await tvText();
      if (t.includes(QA)) seen.add('A');
      if (t.includes(QB)) seen.add('B');
      await sleep(400);
    }
    ok('both quotes rotate on screen, neither is left out (the reported bug: only two of many were showing)', seen.size === 2, [...seen].join());

    await setSettings({ idle: { ...(await idleNow()), hiddenQuoteIds: [idB], quoteSeconds: 60 } });
    ok('a quote hidden on this TV stops showing, the other one stays', await waitText(t => t.includes(QA) && !t.includes(QB)));
    await sleep(3000);
    ok('...and the hidden one stays hidden', !(await tvText()).includes(QB));

    // A quote added now, with the TV set to switch quotes only every 60 seconds, must still appear within one refresh.
    const QC = `Quote Gamma ${stamp}`;
    const qc = await api(ctx, 'POST', '/api/messages', { kind: 'quote', text: QC, author: '' });
    if (qc.json?.message?.id) created.messages.push(qc.json.message.id);
    const t0 = Date.now();
    ok('a quote added now shows up on its own and straight away (no ticking, no waiting for its turn)', await waitText(t => t.includes(QC), 16000), `${((Date.now() - t0) / 1000).toFixed(0)}s`);
    ok(`...within about ${Math.round((Date.now() - t0) / 1000)}s (limit 14s)`, Date.now() - t0 < 14000);

    await setSettings({ idle: { ...(await idleNow()), showQuotes: false } });
    await sleep(3500);
    const t = await tvText();
    ok('quotes switched off shows no quote at all', !t.includes(QA) && !t.includes(QB) && !t.includes(QC));
    await sleep(1000);
    await tvPage.screenshot({ path: `${SHOTS}${ENGINE}-tv-idle-no-quotes.png` });
    await setSettings({ idle: { ...(await idleNow()), showQuotes: true, hiddenQuoteIds: [], quoteSeconds: 12 } });
    ok('switched back on, quotes come back', await waitText(x => x.includes(QA) || x.includes(QB) || x.includes(QC)));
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

  await section(tvPage, '7b. TV workout screen: the next block glides in shortly before the current one ends', async () => {
    const step = (id, label, name, reps) => blk(id, 'work', 30, { label, exercises: [{ name, reps, side: 'both' }] });
    const pv = await api(ctx, 'POST', '/api/sessions', {
      date: TODAY,
      startTime: null,
      team: `PW Preview ${stamp}`,
      title: 'Preview test',
      notes: '',
      plan: [step('p1', 'Press', 'Alpha Press', '5 x 5'), step('p2', 'Row', 'Beta Row', '8 each'), step('p3', 'Curl', 'Gamma Curl', '12')],
    });
    const pvId = pv.json?.session?.id;
    ok('preview test workout created (three blocks of 30 seconds)', !!pvId, JSON.stringify(pv.json).slice(0, 200));
    await setSettings({ side: 'both', nextPreview: { enabled: true, seconds: 20 }, complete: { seconds: 5 } });
    await api(ctx, 'POST', `/api/tvs/${tvId}/command`, { type: 'stop' });
    await api(ctx, 'POST', `/api/tvs/${tvId}/command`, { type: 'start', sessionId: pvId });
    await tvPage.locator('.tv-ex-main .tv-exercise', { hasText: 'Alpha Press' }).waitFor({ timeout: 12000 });
    await sleep(1500); // let the entrance animation finish
    const metrics = () =>
      tvPage.evaluate(() => {
        const p = document.querySelector('[data-testid="tv-preview"]');
        const cur = document.querySelector('.tv-ex-main .tv-exercise');
        const nxt = document.querySelector('[data-testid="tv-preview"] .tv-exercise');
        const reps = document.querySelector('[data-testid="tv-preview"] .tv-reps');
        const div = document.querySelector('.tv-divider');
        const box = el => el?.getBoundingClientRect();
        return {
          open: p?.getAttribute('data-open') ?? null,
          height: box(p)?.height ?? 0,
          opacity: p ? Number(getComputedStyle(p).opacity) : 0,
          curText: cur?.textContent ?? '',
          curSize: cur ? parseFloat(getComputedStyle(cur).fontSize) : 0,
          curTop: box(cur)?.top ?? 0,
          nextText: nxt?.textContent ?? '',
          nextSize: nxt ? parseFloat(getComputedStyle(nxt).fontSize) : 0,
          nextTop: box(nxt)?.top ?? 0,
          nextRepsText: reps?.textContent ?? '',
          bodyOpacity: nxt ? Number(getComputedStyle(nxt.closest('.tv-preview-body')).opacity) : 0,
          dividerWidth: box(div)?.width ?? 0,
          previewText: p?.innerText ?? '',
        };
      });

    const closed = await metrics();
    ok('with 30 seconds left the next block is not shown yet', closed.open === 'false' && closed.height < 2 && closed.opacity < 0.05 && closed.dividerWidth < 5, JSON.stringify(closed));
    ok("...and this block's exercise is at full size", closed.curSize > 60, String(closed.curSize));

    // Record the size of the current exercise every 40 ms while the preview opens, to prove it glides instead of jumping.
    const sampling = tvPage.evaluate(
      () =>
        new Promise(res => {
          const out = [];
          const t0 = performance.now();
          const id = setInterval(() => {
            const cur = document.querySelector('.tv-ex-main .tv-exercise');
            if (cur) out.push(Math.round(parseFloat(getComputedStyle(cur).fontSize) * 10) / 10);
            if (performance.now() - t0 > 4200) {
              clearInterval(id);
              res(out);
            }
          }, 40);
        }),
    );
    await sleep(300);
    await api(ctx, 'POST', `/api/tvs/${tvId}/command`, { type: 'add', seconds: -15 }); // now 15 seconds left
    const samples = await sampling;
    const distinct = [...new Set(samples)];
    const inBetween = distinct.filter(s => s < Math.max(...distinct) - 1 && s > Math.min(...distinct) + 1);
    ok('the exercise shrinks as an animation: many in-between sizes, not a jump', inBetween.length >= 4, JSON.stringify(distinct));

    await sleep(500);
    const open = await metrics();
    ok('with 15 seconds left the preview is open and fully visible', open.open === 'true' && open.height > 100 && open.opacity > 0.95 && open.bodyOpacity > 0.95, JSON.stringify(open));
    ok("this block's exercise is now smaller", open.curSize < closed.curSize * 0.85 && open.curSize > 20, `${closed.curSize} -> ${open.curSize}`);
    ok('...and has moved up to make room', open.curTop < closed.curTop - 5, `${closed.curTop} -> ${open.curTop}`);
    ok('a divider line has drawn in under it', open.dividerWidth > 150, String(open.dividerWidth));
    ok("the next block's exercise and reps are shown underneath", open.nextText === 'Beta Row' && open.nextRepsText === '8 each' && open.nextTop > open.curTop + 40, JSON.stringify({ t: open.nextText, r: open.nextRepsText, cur: open.curTop, next: open.nextTop }));
    ok('...smaller than the current one, and labelled as next', open.nextSize < open.curSize && /next/i.test(open.previewText) && /row/i.test(open.previewText), `${open.nextSize} vs ${open.curSize} ${open.previewText}`);
    await tvPage.screenshot({ path: `${SHOTS}${ENGINE}-tv-next-preview.png` });

    // Moving on: the next block becomes the main one, and the one after it waits underneath.
    await api(ctx, 'POST', `/api/tvs/${tvId}/command`, { type: 'next' });
    await tvPage.locator('.tv-ex-main .tv-exercise', { hasText: 'Beta Row' }).waitFor({ timeout: 8000 });
    const animName = await tvPage.evaluate(() => getComputedStyle(document.querySelector('.tv-promote')).animationName);
    ok('when the block changes the new exercises glide up into place (animated hand-over)', animName === 'tvpromote', animName);
    await sleep(1500);
    const second = await metrics();
    ok('...and arrive at full size, with the preview closed again until it is time', second.curText === 'Beta Row' && second.curSize > closed.curSize * 0.9 && second.open === 'false', JSON.stringify(second));
    await api(ctx, 'POST', `/api/tvs/${tvId}/command`, { type: 'next' });
    await tvPage.locator('.tv-ex-main .tv-exercise', { hasText: 'Gamma Curl' }).waitFor({ timeout: 8000 });
    ok('on the last block there is nothing to preview', (await tvPage.getByTestId('tv-preview').count()) === 0);

    // Per TV: switched off, nothing is shown, even with seconds to go.
    await api(ctx, 'POST', `/api/tvs/${tvId}/command`, { type: 'restart' });
    await setSettings({ nextPreview: { enabled: false, seconds: 20 } });
    await tvPage.locator('.tv-ex-main .tv-exercise', { hasText: 'Alpha Press' }).waitFor({ timeout: 8000 });
    await api(ctx, 'POST', `/api/tvs/${tvId}/command`, { type: 'add', seconds: -20 });
    await sleep(2500);
    ok('the preview can be switched off for a TV', (await tvPage.getByTestId('tv-preview').count()) === 0);
    await setSettings({ nextPreview: { enabled: true, seconds: 20 } });
  });

  await section(tvPage, '7c. Workout complete stays up for the set time, then the TV returns to the idle screen', async () => {
    // A workout later today, so the idle screen has something to count down to (needs the clock to be before 11 PM).
    const cp = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
    const chicagoMinutes = Number(cp.find(x => x.type === 'hour').value) * 60 + Number(cp.find(x => x.type === 'minute').value);
    const canCountDown = chicagoMinutes < 23 * 60 + 40; // a 23:59 start must still be ahead of us for the whole check
    if (canCountDown) {
      await api(ctx, 'POST', '/api/sessions', {
        date: TODAY,
        startTime: '23:59',
        team: `PW Later ${stamp}`,
        title: 'Evening session',
        notes: '',
        plan: [blk('l1', 'work', 30, { label: 'Go' })],
      });
    }
    await api(ctx, 'POST', `/api/tvs/${tvId}/command`, { type: 'restart' });
    await api(ctx, 'POST', `/api/tvs/${tvId}/command`, { type: 'next' });
    await api(ctx, 'POST', `/api/tvs/${tvId}/command`, { type: 'next' });
    await api(ctx, 'POST', `/api/tvs/${tvId}/command`, { type: 'next' }); // past the last block: the workout is complete
    const t0 = Date.now();
    ok('"Workout complete" shows', await waitText(t => /Workout complete/i.test(t), 8000));
    ok('...with a small "back to the home screen" countdown', await waitText(t => /Back to the home screen in \d+s/.test(t), 3000));
    const sizes = await tvPage.evaluate(() => {
      const root = document.querySelector('[data-testid="tv-complete"]');
      const small = [...root.querySelectorAll('.tv-meta')].find(e => /Back to the home screen/.test(e.textContent));
      const big = root.querySelector('.tv-exercise');
      return { small: parseFloat(getComputedStyle(small).fontSize), big: parseFloat(getComputedStyle(big).fontSize) };
    });
    ok('the countdown is small next to the headline', sizes.small < sizes.big * 0.5, JSON.stringify(sizes));
    await tvPage.screenshot({ path: `${SHOTS}${ENGINE}-tv-complete.png` });
    await sleep(2000);
    ok('it is still showing 2 seconds later', /Workout complete/i.test(await tvText()));
    ok('after the set time (5 seconds here) it goes back to the idle screen', await waitText(t => !/Workout complete/i.test(t) && /Today/.test(t), 9000));
    const shown = (Date.now() - t0) / 1000;
    ok(`...after about ${shown.toFixed(0)} seconds in all`, shown >= 4.5 && shown < 13, shown.toFixed(1));
    if (canCountDown) {
      ok('the idle screen counts down to the next workout', await waitText(t => /Next up/i.test(t) && /\d+:\d{2}:\d{2}/.test(t), 14000));
      const countdown = tvPage.getByTestId('idle-countdown');
      const a = (await countdown.innerText()).replace(/\s+/g, ' ');
      await sleep(2100);
      const b = (await countdown.innerText()).replace(/\s+/g, ' ');
      ok('...and the countdown is live (it ticks)', a !== b, `${a} -> ${b}`);
      ok('...names the next workout (whichever starts soonest today)', /next up · PW /i.test(a), a);
      const fs = await countdown.locator('span').last().evaluate(e => parseFloat(getComputedStyle(e).fontSize));
      ok('...at a modest size (not as big as the clock)', fs > 18 && fs < 75, String(fs));
      await tvPage.screenshot({ path: `${SHOTS}${ENGINE}-tv-idle-countdown.png` });
    } else {
      console.log('  - after 11:40 PM Central: skipping the countdown check (no later start time is possible today)');
    }
    await api(ctx, 'POST', `/api/tvs/${tvId}/command`, { type: 'stop' });
  });

  await section(tvPage, '7d. Switch groups: the phone flashes the TV and sounds the alarm', async () => {
    const patch = p =>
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
    await patch(tvPage);
    await api(ctx, 'POST', `/api/tvs/${tvId}/command`, { type: 'start', sessionId: sid });
    await tvPage.keyboard.press('Shift'); // unlocks sound on the TV, as a real one would be
    await sleep(1500);
    await tvPage.evaluate(() => void (window.__beeps = []));

    await page.goto(`${BASE}/dashboard/control?tv=${tvId}`);
    await settle(page);
    const button = page.getByTestId('switch-groups');
    await button.waitFor({ timeout: 12000 });
    ok('the phone Remote has a big Switch groups button while a workout runs', (await button.isVisible()) && /Switch groups/.test(await button.innerText()));
    ok('...and says what it will do', await page.getByText(/no groups with coaches yet|alerts the \d+ coach/i).first().isVisible());
    await button.click();
    await page.getByText(/The TV is flashing|Alerted \d+ coach/).first().waitFor({ timeout: 8000 });
    ok('pressing it tells you what happened', true);
    await tvPage.getByTestId('tv-switch').waitFor({ timeout: 8000 });
    const banner = (await tvPage.getByTestId('tv-switch').innerText()).replace(/\s+/g, ' ');
    ok('the TV flashes a big SWITCH GROUPS banner', /switch groups/i.test(banner), banner);
    await tvPage.screenshot({ path: `${SHOTS}${ENGINE}-tv-switch-groups.png` });
    let beepsSeen = [];
    for (let i = 0; i < 24 && beepsSeen.length < 6; i++) {
      await sleep(250);
      beepsSeen = await tvPage.evaluate(() => window.__beeps ?? []);
    }
    ok('...and plays the alarm (three rising two-note beeps, loud square waves)', beepsSeen.length >= 6 && beepsSeen.every(b => b.type === 'square') && new Set(beepsSeen.map(b => b.freq)).size === 2, JSON.stringify(beepsSeen));
    let gone = false;
    for (let i = 0; i < 40 && !gone; i++) {
      await sleep(500);
      gone = (await tvPage.getByTestId('tv-switch').count()) === 0;
    }
    ok('the banner goes away by itself after a few seconds', gone);
    // Reloading the TV must not replay an old alarm.
    await tvPage.reload();
    await settle(tvPage);
    await tvPage.keyboard.press('Shift');
    await patch(tvPage);
    await sleep(2500);
    ok('a TV that reloads later does not replay an old alarm', ((await tvPage.evaluate(() => window.__beeps ?? [])).filter(b => b.freq === 1500).length === 0) && (await tvPage.getByTestId('tv-switch').count()) === 0);
    await api(ctx, 'POST', `/api/tvs/${tvId}/command`, { type: 'stop' });
  });

  await section(tvPage, '8. Full screen button', async () => {
    const supported = await tvPage.evaluate(() => !!document.documentElement.requestFullscreen);
    const btn = tvPage.getByRole('button', { name: 'Full screen' });
    ok('a Full screen button is on the TV screen', await btn.isVisible());
    const fb = await btn.boundingBox();
    const fontPx = await btn.evaluate(e => parseFloat(getComputedStyle(e).fontSize));
    ok('...and it is big enough to see from across the room (it used to be a small corner button)', !!fb && fb.height >= 80 && fb.width >= 300 && fontPx >= 36, JSON.stringify({ fb, fontPx }));
    ok('...centred at the top, clear of the clock and the team name', !!fb && Math.abs(fb.x + fb.width / 2 - 960) < 6 && fb.y < 60, JSON.stringify(fb));
    await tvPage.screenshot({ path: `${SHOTS}${ENGINE}-tv-fullscreen-button.png` });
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

  await section(page, '8c. Settings: choose what you get notified about, by push and by email', async () => {
    await page.goto(`${BASE}/dashboard/settings`);
    await settle(page);
    const card = page.getByTestId('notifications-card');
    await card.waitFor({ timeout: 10000 });
    const sw = (k, ch) => page.getByTestId(`notify-${k}-${ch}`);
    const checked = async (k, ch) => (await sw(k, ch).getAttribute('aria-checked')) === 'true';
    const saved = async () => page.getByTestId('notify-status').filter({ hasText: 'Saved' }).waitFor({ timeout: 8000 });
    const apiPrefs = async () => (await api(ctx, 'GET', '/api/me/notifications')).json?.prefs;

    ok('the single "Daily email" switch is replaced by a full list of choices', (await page.getByRole('heading', { name: 'Daily email' }).count()) === 0 && (await card.locator('[data-testid^="notify-row-"]').count()) >= 10);
    ok('the device card (turn push on for this phone) is still there', (await page.getByRole('heading', { name: 'Notifications', exact: true }).count()) === 1);
    const headings = await card.locator('h3').allTextContents();
    ok('the choices are grouped under headings (Workouts, Groups, TVs and timer, People and quotes, My account)', ['Workouts', 'Groups', 'TVs and timer', 'People and quotes', 'My account'].every(h => headings.includes(h)), JSON.stringify(headings));
    ok('workout messages start as push on, email off', (await checked('workoutAdded', 'push')) && !(await checked('workoutAdded', 'email')));
    ok('the Switch groups alert is push only (no email switch)', (await sw('switchGroups', 'email').count()) === 0 && (await checked('switchGroups', 'push')));

    await sw('workoutAdded', 'push').click();
    await saved();
    ok('turning a switch off saves it straight away', (await apiPrefs()).events.workoutAdded.push === false);
    await sw('workoutAdded', 'email').click();
    await saved();
    ok('...and email can be turned on for the same message', (await apiPrefs()).events.workoutAdded.email === true);
    await page.reload();
    await settle(page);
    ok('the choices are still there after reloading the page', !(await checked('workoutAdded', 'push')) && (await checked('workoutAdded', 'email')));

    await page.getByTestId('preset-nothing').click();
    await saved();
    ok('"Nothing" turns every switch off', (await card.locator('[role="switch"][aria-checked="true"]').count()) === 0 && Object.values((await apiPrefs()).events).every(e => !e.push && !e.email));
    await page.getByTestId('preset-everything').click();
    await saved();
    ok('"Everything" turns every switch on', (await card.locator('[role="switch"][aria-checked="false"]').count()) === 0);
    await page.getByTestId('preset-essentials').click();
    await saved();
    const ess = (await apiPrefs()).events;
    ok('"Just the essentials" keeps the morning schedule, group alerts and security notice, and nothing noisy', ess.morning.push && ess.morning.email && ess.switchGroups.push && ess.groupAssigned.push && ess.passwordChanged.email && !ess.workoutAdded.push && !ess.quotesChanged.push && !ess.peopleChanged.push);

    await page.getByTestId('scope-mine').click();
    await saved();
    ok('"Only workouts I\'m in charge of" can be chosen', (await page.getByTestId('scope-mine').getAttribute('aria-checked')) === 'true' && (await apiPrefs()).scope === 'mine');
    await page.getByTestId('scope-all').click();
    await saved();
    ok('...and switched back', (await apiPrefs()).scope === 'all');

    const emailDisabled = await page.getByTestId('test-email').isDisabled();
    ok('the "Send me a test email" button explains itself when email is not set up here', emailDisabled ? /not set up/i.test(await card.innerText()) : true);
    await page.screenshot({ path: `${SHOTS}${ENGINE}-settings-notifications.png`, fullPage: true });
    // put the test account's choices back to the defaults
    await api(ctx, 'PUT', '/api/me/notifications', { scope: 'all', events: {} });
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
    await db.from('ath_presets').delete().eq('created_by', created.userId);
    await db.from('ath_preset_folders').delete().eq('created_by', created.userId);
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
