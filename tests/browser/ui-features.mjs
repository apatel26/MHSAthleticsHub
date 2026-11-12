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

const ONLY = (process.env.ONLY ?? '').split(',').map(x => x.trim()).filter(Boolean); // e.g. ONLY=5,7b runs just those sections
async function section(page, name, fn) {
  if (ONLY.length && !ONLY.includes(name.match(/^(\w+)\./)?.[1] ?? '')) return;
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

  // ── 3b. Coaches on Site: groups, the coaches in charge of them, and coach presets ──────────────────────────
  await section(page, '3b. Coaches on Site: groups, coaches and coach presets', async () => {
    await page.goto(`${BASE}/dashboard/schedule`);
    await settle(page);
    await page.getByRole('button', { name: /Add workout/ }).first().click();
    let dlg = page.getByRole('dialog');
    await dlg.getByLabel('Team').pressSequentially(`PW Groups ${stamp}`, { delay: 8 });
    await dlg.getByLabel('Title').pressSequentially('Circuit', { delay: 8 });
    ok('the workout form no longer has the groups editor (it moved to Coaches on Site)', (await dlg.getByTestId('groups-editor').count()) === 0 && (await dlg.getByRole('heading', { name: 'Groups and coaches' }).count()) === 0);
    ok('...and says where the coaches are set instead', /Coaches on Site/.test(await dlg.getByTestId('coaches-hint').innerText()));
    await dlg.getByRole('button', { name: 'Add workout' }).last().click();
    await dlg.waitFor({ state: 'hidden', timeout: 10000 });

    const card = page.locator('article', { hasText: `PW Groups ${stamp}` });
    await card.waitFor({ timeout: 8000 });
    const cosBtn = card.getByTestId('coaches-on-site');
    const presetBtn = card.getByTestId('save-as-preset');
    ok('the workout card has a Coaches on Site button', (await cosBtn.isVisible()) && /Coaches on Site/.test(await cosBtn.innerText()));
    const cb = await cosBtn.boundingBox();
    const pb = await presetBtn.boundingBox();
    ok('...right next to the Preset button, on the same row', !!cb && !!pb && cb.x > pb.x && cb.x - (pb.x + pb.width) < 40 && Math.abs(cb.y - pb.y) < 6, JSON.stringify({ cb, pb }));
    await page.screenshot({ path: `${SHOTS}${ENGINE}-card-coaches-button.png` });

    // Open it: groups on the right, coach presets on the left.
    await cosBtn.click();
    dlg = page.getByRole('dialog', { name: 'Coaches on Site' });
    await dlg.waitFor({ timeout: 8000 });
    const ge = dlg.getByTestId('groups-editor');
    const side = dlg.getByTestId('group-presets');
    ok('Coaches on Site opens with the groups editor, empty to start', (await ge.isVisible()) && (await ge.getByTestId('group-row').count()) === 0);
    ok('...and a "Coach presets" list on the left', (await side.isVisible()) && /coach presets/i.test(await side.innerText())); // the heading is drawn in capitals
    const gb = await ge.boundingBox();
    const sb = await side.boundingBox();
    ok('...the presets sit to the left of the groups', !!gb && !!sb && sb.x + sb.width <= gb.x + 2, JSON.stringify({ sb, gb }));
    await side.locator('[data-testid="group-presets-empty"], [data-testid="group-preset"], [data-testid="group-presets-not-ready"]').first().waitFor({ timeout: 8000 });
    const presetsReady = (await api(ctx, 'GET', '/api/group-presets')).status === 200;
    const presetCount = async () => ((await api(ctx, 'GET', '/api/group-presets')).json?.presets ?? []).length;

    // Choose coaches and name the groups, exactly as before.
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
    await page.screenshot({ path: `${SHOTS}${ENGINE}-coaches-on-site.png` });

    // Save changes keeps them on the workout, and does NOT make a preset.
    const before = presetsReady ? await presetCount() : 0;
    await dlg.getByTestId('coaches-save').click();
    await dlg.waitFor({ state: 'hidden', timeout: 10000 });
    const groupsOf = async team => (await api(ctx, 'GET', `/api/sessions?date=${TODAY}`)).json?.sessions?.find(s => s.team === team);
    const gw = await groupsOf(`PW Groups ${stamp}`);
    ok('Save changes puts both groups and their coach on the workout', JSON.stringify(gw?.groups?.map(g => [g.name, g.coachIds])) === JSON.stringify([['Squat rack', [created.userId]], ['Group B', [created.userId]]]), JSON.stringify(gw?.groups));
    ok('...without making a preset (you never need one)', !presetsReady || (await presetCount()) === before);
    await page.getByTestId('session-groups').first().waitFor({ timeout: 8000 });
    ok('the workout card shows each group and who is in charge', /Squat rack: UI Tester/.test(await page.getByTestId('session-groups').first().innerText()));

    // Editing the workout itself no longer touches the coaches.
    await card.getByRole('button', { name: 'Edit' }).click();
    dlg = page.getByRole('dialog', { name: 'Edit workout' });
    await dlg.waitFor({ timeout: 8000 });
    ok('the Edit form has no coaches or groups in it', (await dlg.getByTestId('groups-editor').count()) === 0);
    const titleBox = dlg.getByLabel('Title');
    await titleBox.click();
    await page.keyboard.press('ControlOrMeta+a');
    await titleBox.pressSequentially('Circuit v2', { delay: 8 });
    await dlg.getByRole('button', { name: 'Save changes' }).click();
    await dlg.waitFor({ state: 'hidden', timeout: 10000 });
    const edited = await groupsOf(`PW Groups ${stamp}`);
    ok('saving a new title leaves the groups and coaches exactly as they were', edited?.title === 'Circuit v2' && JSON.stringify(edited?.groups) === JSON.stringify(gw?.groups), JSON.stringify(edited));

    // Reopen: the saved groups load back; a duplicate name is refused; a group can be removed.
    await cosBtn.click();
    dlg = page.getByRole('dialog', { name: 'Coaches on Site' });
    await dlg.waitFor({ timeout: 8000 });
    const ge2 = dlg.getByTestId('groups-editor');
    ok('reopening shows the saved groups again', (await ge2.getByTestId('group-row').count()) === 2 && (await ge2.getByLabel('Name of group 1').inputValue()) === 'Squat rack');
    await ge2.getByRole('button', { name: /Remove Group B/ }).click();
    ok('a group can be removed', (await ge2.getByTestId('group-row').count()) === 1);
    await ge2.getByRole('button', { name: /Add a group/ }).click();
    const g2 = ge2.getByLabel('Name of group 2');
    await g2.click();
    await page.keyboard.press('ControlOrMeta+a');
    await g2.pressSequentially('squat rack', { delay: 8 });
    await dlg.getByTestId('coaches-save').click();
    await page.getByText(/different name/i).first().waitFor({ timeout: 6000 });
    ok('two groups with the same name are refused with a clear message (the window stays open)', await dlg.isVisible());
    await ge2.getByTestId('group-row').nth(1).getByRole('button', { name: /^Remove/ }).click(); // take out the duplicate

    if (!presetsReady) {
      ok('without the coach preset table the left side says it needs a database update, and nothing breaks', await dlg.getByTestId('group-presets-not-ready').isVisible());
      ok('...Save as preset is switched off, while Save changes still works', await dlg.getByTestId('open-save-group-preset').isDisabled());
      await dlg.getByTestId('coaches-save').click();
      await dlg.waitFor({ state: 'hidden', timeout: 10000 });
      const only = await groupsOf(`PW Groups ${stamp}`);
      ok('after removing the extra group the workout keeps just the first', JSON.stringify(only?.groups?.map(g => g.name)) === JSON.stringify(['Squat rack']));
      return;
    }

    // ── Coach presets ──
    const staff = `PW Staff ${stamp}`;
    await dlg.getByTestId('open-save-group-preset').click();
    await dlg.getByTestId('group-preset-name').pressSequentially(staff, { delay: 8 });
    ok('Save as preset asks for a name, and says the workout itself is saved with Save changes', /saved with Save changes/i.test(await dlg.getByTestId('group-preset-form').innerText()));
    await dlg.getByTestId('group-preset-save').click();
    const mine = dlg.getByTestId('group-preset').filter({ hasText: staff });
    await mine.waitFor({ timeout: 8000 });
    ok('the new preset appears on the left, with how many groups and coaches it holds', /1 group · 1 coach/.test(await mine.innerText()), await mine.innerText());
    const stored = ((await api(ctx, 'GET', '/api/group-presets')).json?.presets ?? []).find(p => p.name === staff);
    ok('...and is saved for everyone (name, group and coach)', JSON.stringify(stored?.groups?.map(g => [g.name, g.coachIds])) === JSON.stringify([['Squat rack', [created.userId]]]), JSON.stringify(stored));
    const stillSaved = await groupsOf(`PW Groups ${stamp}`);
    ok('making a preset did not change the workout (it still has the groups it was saved with)', stillSaved?.groups?.length === 2, JSON.stringify(stillSaved?.groups));
    await page.screenshot({ path: `${SHOTS}${ENGINE}-coach-presets.png` });
    await dlg.getByRole('button', { name: 'Cancel' }).last().click();
    await dlg.waitFor({ state: 'hidden', timeout: 10000 });

    // Apply it to a different workout, then save.
    const made = await api(ctx, 'POST', '/api/sessions', {
      date: TODAY,
      startTime: '16:30',
      team: `PW Groups B ${stamp}`,
      title: 'Second circuit',
      notes: '',
      plan: [{ type: 'block', id: 'gb1', label: 'Squat', kind: 'work', seconds: 30 }],
    });
    ok('a second workout (no coaches yet) was created', made.status === 200, JSON.stringify(made.json));
    await page.reload();
    await settle(page);
    const card2 = page.locator('article', { hasText: `PW Groups B ${stamp}` });
    await card2.getByTestId('coaches-on-site').click();
    dlg = page.getByRole('dialog', { name: 'Coaches on Site' });
    await dlg.waitFor({ timeout: 8000 });
    ok('the second workout starts with no groups', (await dlg.getByTestId('group-row').count()) === 0);
    const mine2 = dlg.getByTestId('group-preset').filter({ hasText: staff });
    await mine2.waitFor({ timeout: 8000 });
    await mine2.getByTestId('group-preset-apply').click();
    ok('Apply fills in the groups and coaches from the preset', (await dlg.getByTestId('group-row').count()) === 1 && (await dlg.getByLabel('Name of group 1').inputValue()) === 'Squat rack' && (await dlg.getByTestId('group-row').nth(0).getByRole('button', { name: 'UI Tester' }).getAttribute('aria-pressed')) === 'true');
    ok('...but nothing is kept on the workout until Save changes', ((await groupsOf(`PW Groups B ${stamp}`))?.groups ?? []).length === 0);
    await dlg.getByTestId('coaches-save').click();
    await dlg.waitFor({ state: 'hidden', timeout: 10000 });
    const applied = await groupsOf(`PW Groups B ${stamp}`);
    ok('Save changes then keeps them on the workout', JSON.stringify(applied?.groups?.map(g => [g.name, g.coachIds])) === JSON.stringify([['Squat rack', [created.userId]]]), JSON.stringify(applied?.groups));
    ok('...with its own group ids (not shared with the other workout)', !!applied?.groups?.[0]?.id && applied.groups[0].id !== gw?.groups?.[0]?.id);

    // Replace a preset by saving under the same name, then delete it.
    await card2.getByTestId('coaches-on-site').click();
    dlg = page.getByRole('dialog', { name: 'Coaches on Site' });
    await dlg.waitFor({ timeout: 8000 });
    await dlg.getByRole('button', { name: /Add a group/ }).click();
    await dlg.getByTestId('open-save-group-preset').click();
    await dlg.getByTestId('group-preset-name').pressSequentially(staff.toLowerCase(), { delay: 8 });
    ok('typing the name of an existing preset offers to replace it', /Replace preset/.test(await dlg.getByTestId('group-preset-save').innerText()) && /already a preset/i.test(await dlg.getByTestId('group-preset-form').innerText()));
    page.once('dialog', d => void d.accept());
    await dlg.getByTestId('group-preset-save').click();
    await dlg.getByTestId('group-preset').filter({ hasText: /2 groups/ }).first().waitFor({ timeout: 8000 });
    ok('...and the preset now holds both groups (still one preset, same name)', ((await api(ctx, 'GET', '/api/group-presets')).json?.presets ?? []).filter(p => p.name === staff).length === 1);
    page.once('dialog', d => void d.accept());
    await dlg.getByRole('button', { name: `Delete ${staff}` }).click();
    await mine2.waitFor({ state: 'detached', timeout: 8000 });
    ok('a preset can be deleted from the list', !((await api(ctx, 'GET', '/api/group-presets')).json?.presets ?? []).some(p => p.name === staff));
    const stays = await groupsOf(`PW Groups B ${stamp}`);
    ok('...and workouts that used it keep their coaches', stays?.groups?.length === 1, JSON.stringify(stays?.groups));
    await dlg.getByRole('button', { name: 'Cancel' }).last().click();
    await dlg.waitFor({ state: 'hidden', timeout: 10000 });
  });

  // ── 3b2. The coach presets screen, with the preset list faked ──────────────────────────────────────────
  // The real list needs the ath_group_presets table. Faking just those few answers lets the whole left side (list, Apply,
  // Save as preset, Replace, Delete) be checked in the browser whether or not this database has the table yet.
  await section(page, '3b2. Coach presets screen (the preset list is faked here)', async () => {
    const team = `PW Fake ${stamp}`;
    const me = created.userId;
    const ghost = '99999999-9999-4999-8999-999999999999'; // a coach who is no longer active
    const made = await api(ctx, 'POST', '/api/sessions', { date: TODAY, startTime: '17:30', team, title: 'Fake presets', notes: '', plan: [{ type: 'block', id: 'fk1', label: 'Squat', kind: 'work', seconds: 30 }] });
    ok('a workout for the coach preset screen was created', made.status === 200, JSON.stringify(made.json));

    let fake = [
      { id: 'f1', name: 'Varsity football staff', groups: [{ id: 'x1', name: 'Linemen', coachIds: [me] }, { id: 'x2', name: 'Backs', coachIds: [me, ghost] }], createdAt: '', updatedAt: '' },
      { id: 'f2', name: 'Baseball', groups: [{ id: 'x3', name: 'Infield', coachIds: [me] }], createdAt: '', updatedAt: '' },
    ];
    const calls = [];
    await page.route('**/api/group-presets**', async route => {
      const req = route.request();
      const method = req.method();
      const path = new URL(req.url()).pathname;
      const body = method === 'POST' || method === 'PATCH' ? req.postDataJSON() : null;
      calls.push({ method, path, body });
      const json = (status, data) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
      const id = path.split('/').pop();
      if (method === 'GET') return json(200, { presets: [...fake].sort((a, b) => a.name.localeCompare(b.name)) });
      if (method === 'POST') {
        const p = { id: `f${fake.length + 10}`, name: body.name, groups: body.groups, createdAt: '', updatedAt: '' };
        fake.push(p);
        return json(200, { preset: p });
      }
      if (method === 'PATCH') {
        const p = fake.find(x => x.id === id);
        if (body.groups) p.groups = body.groups;
        if (body.name) p.name = body.name;
        return json(200, { preset: p });
      }
      if (method === 'DELETE') {
        fake = fake.filter(x => x.id !== id);
        return json(200, { ok: true });
      }
      return route.continue();
    });
    try {
      await page.goto(`${BASE}/dashboard/schedule`);
      await settle(page);
      const card = page.locator('article', { hasText: team });
      await card.getByTestId('coaches-on-site').click();
      let dlg = page.getByRole('dialog', { name: 'Coaches on Site' });
      const items = dlg.getByTestId('group-preset');
      await items.nth(1).waitFor({ timeout: 8000 });
      const names = await dlg.getByTestId('group-preset-name-text').allTextContents();
      ok('the left side lists every coach preset, A to Z', JSON.stringify(names) === JSON.stringify(['Baseball', 'Varsity football staff']), JSON.stringify(names));
      ok('...each with how many groups and coaches it holds', /1 group · 1 coach/.test(await items.nth(0).innerText()) && /2 groups · 2 coaches/.test(await items.nth(1).innerText()));
      await page.screenshot({ path: `${SHOTS}${ENGINE}-coach-presets-list.png` });

      // Apply: fills the groups in, leaves out a coach who is no longer active, and saves nothing yet.
      await dlg.getByRole('button', { name: 'Apply Varsity football staff' }).click();
      const rows = dlg.getByTestId('group-row');
      ok('Apply fills in the groups from the preset', (await rows.count()) === 2 && (await dlg.getByLabel('Name of group 1').inputValue()) === 'Linemen' && (await dlg.getByLabel('Name of group 2').inputValue()) === 'Backs');
      ok('...with the coach already marked in charge', (await rows.nth(1).getByRole('button', { name: 'UI Tester' }).getAttribute('aria-pressed')) === 'true');
      await page.getByText(/no longer active/i).first().waitFor({ timeout: 6000 });
      ok('...and tells you a coach who is no longer active was left out (no "Former coach" left behind)', (await dlg.getByText('Former coach').count()) === 0);
      await page.getByText(/Press Save changes/).first().waitFor({ timeout: 6000 });
      const afterApply = (await api(ctx, 'GET', `/api/sessions?date=${TODAY}`)).json?.sessions?.find(s => s.team === team);
      ok('...but nothing is on the workout until Save changes', (afterApply?.groups ?? []).length === 0);
      await dlg.getByTestId('coaches-save').click();
      await dlg.waitFor({ state: 'hidden', timeout: 10000 });
      const saved = (await api(ctx, 'GET', `/api/sessions?date=${TODAY}`)).json?.sessions?.find(s => s.team === team);
      ok('Save changes keeps them, with new ids and only the active coach', JSON.stringify(saved?.groups?.map(g => [g.name, g.coachIds])) === JSON.stringify([['Linemen', [me]], ['Backs', [me]]]) && saved.groups.every(g => !['x1', 'x2'].includes(g.id)), JSON.stringify(saved?.groups));
      ok('...and applying a preset never changed the preset itself', fake.find(p => p.id === 'f1').groups[1].coachIds.length === 2 && !calls.some(c => c.method === 'PATCH'));

      // Save as preset: a new name makes a new preset, and never saves the workout.
      await card.getByTestId('coaches-on-site').click();
      dlg = page.getByRole('dialog', { name: 'Coaches on Site' });
      await dlg.getByTestId('group-preset').first().waitFor({ timeout: 8000 });
      await dlg.getByRole('button', { name: /Remove Backs/ }).click(); // a change that is NOT saved on the workout
      await dlg.getByTestId('open-save-group-preset').click();
      await dlg.getByTestId('group-preset-name').pressSequentially('Staff copy', { delay: 8 });
      ok('a new name offers "Save preset"', /^\s*Save preset\s*$/.test(await dlg.getByTestId('group-preset-save').innerText()));
      await dlg.getByTestId('group-preset-save').click();
      await dlg.getByTestId('group-preset').filter({ hasText: 'Staff copy' }).waitFor({ timeout: 8000 });
      const post = calls.find(c => c.method === 'POST');
      ok('Save as preset sends the name and the groups, and the new preset appears on the left', post?.body?.name === 'Staff copy' && post.body.groups.length === 1 && post.body.groups[0].name === 'Linemen', JSON.stringify(post));
      const still = (await api(ctx, 'GET', `/api/sessions?date=${TODAY}`)).json?.sessions?.find(s => s.team === team);
      ok('...and the workout itself was not changed by it (it still has both groups)', still?.groups?.length === 2, JSON.stringify(still?.groups));
      ok('...the save box closes afterwards', (await dlg.getByTestId('group-preset-form').count()) === 0);

      // Replace: the same name (any capitals) replaces that preset's groups after you confirm.
      await dlg.getByTestId('open-save-group-preset').click();
      await dlg.getByTestId('group-preset-name').pressSequentially('baseball', { delay: 8 });
      ok('typing the name of an existing preset switches the button to "Replace preset" and explains it', /Replace preset/.test(await dlg.getByTestId('group-preset-save').innerText()) && /already a preset called/i.test(await dlg.getByTestId('group-preset-form').innerText()));
      page.once('dialog', d => void d.accept());
      await dlg.getByTestId('group-preset-save').click();
      await page.getByText('Preset replaced').first().waitFor({ timeout: 8000 });
      const patch = calls.find(c => c.method === 'PATCH');
      ok('Replace changes only that preset, sending just the groups', patch?.path.endsWith('/f2') && !('name' in patch.body) && patch.body.groups.length === 1, JSON.stringify(patch));
      ok('...and it is still called Baseball', fake.find(p => p.id === 'f2').name === 'Baseball');

      // Delete.
      page.once('dialog', d => void d.accept());
      await dlg.getByRole('button', { name: 'Delete Staff copy' }).click();
      await dlg.getByTestId('group-preset').filter({ hasText: 'Staff copy' }).waitFor({ state: 'detached', timeout: 8000 });
      ok('a preset can be deleted, and leaves the list', calls.some(c => c.method === 'DELETE' && c.path.endsWith('/f3')) || calls.some(c => c.method === 'DELETE'), JSON.stringify(calls.filter(c => c.method === 'DELETE')));
      const keep = (await api(ctx, 'GET', `/api/sessions?date=${TODAY}`)).json?.sessions?.find(s => s.team === team);
      ok('...and the workout keeps its coaches', keep?.groups?.length === 2);
      await dlg.getByRole('button', { name: 'Cancel' }).last().click();
      await dlg.waitFor({ state: 'hidden', timeout: 10000 });
    } finally {
      await page.unroute('**/api/group-presets**').catch(() => {});
    }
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

    // Putting presets in order: the Move up / Move down buttons and dragging a preset to a spot. The save call is intercepted,
    // so this checks what the coach sees and exactly what is sent, whatever the state of the database column behind it.
    {
      for (const nm of ['Order B', 'Order C']) {
        const mk2 = await api(ctx, 'POST', '/api/presets', { fromSessionId: made0.json.session.id, name: `PW ${nm} ${stamp}`, folderId: myFolder.id });
        if (mk2.status !== 200) throw new Error(`could not save a second preset: ${JSON.stringify(mk2.json)}`);
      }
      await page.reload();
      await settle(page);
      await panel.getByTestId('new-folder').waitFor({ timeout: 10000 });
      const sent = [];
      await page.route('**/api/presets/reorder', route => {
        sent.push(route.request().postDataJSON());
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, ordered: true }) });
      });
      const inFolder = panel.getByTestId(`folder-${myFolder.id}`);
      const order = () => inFolder.evaluate(el => [...el.querySelectorAll('li[data-testid^="preset-"]')].map(li => li.dataset.testid.slice(7)));
      const settleOrder = async want => {
        for (let i = 0; i < 20 && JSON.stringify(await order()) !== JSON.stringify(want); i++) await sleep(150);
        return order();
      };
      const swap = (list, a, b) => list.map((x, i) => (i === a ? list[b] : i === b ? list[a] : x));
      const before = (list, moving, target) => {
        const rest = list.filter(x => x !== moving);
        rest.splice(rest.indexOf(target), 0, moving);
        return rest;
      };
      const after = (list, moving, target) => {
        const rest = list.filter(x => x !== moving);
        rest.splice(rest.indexOf(target) + 1, 0, moving);
        return rest;
      };

      let ids = await order();
      ok('three presets are listed in the folder', ids.length === 3, JSON.stringify(ids));
      ok('the first one cannot move up and the last one cannot move down', (await inFolder.getByTestId(`preset-${ids[0]}`).getByTestId('preset-up').isDisabled()) && (await inFolder.getByTestId(`preset-${ids[2]}`).getByTestId('preset-down').isDisabled()));

      await inFolder.getByTestId(`preset-${ids[0]}`).getByTestId('preset-down').click();
      let want = swap(ids, 0, 1);
      ok('Move down puts a preset one place lower, at once', JSON.stringify(await settleOrder(want)) === JSON.stringify(want), JSON.stringify({ want, got: await order() }));
      ok('...and sends the new order of the folder to the server', JSON.stringify(sent.at(-1)) === JSON.stringify({ folderId: myFolder.id, ids: want }), JSON.stringify(sent.at(-1)));
      ids = want;

      await inFolder.getByTestId(`preset-${ids[2]}`).getByTestId('preset-up').click();
      want = swap(ids, 1, 2);
      ok('Move up puts a preset one place higher', JSON.stringify(await settleOrder(want)) === JSON.stringify(want) && JSON.stringify(sent.at(-1)) === JSON.stringify({ folderId: myFolder.id, ids: want }), JSON.stringify({ want, got: await order(), sent: sent.at(-1) }));
      ids = want;

      if (ENGINE === 'chromium') {
        const rowBox = await inFolder.getByTestId(`preset-${ids[0]}`).boundingBox();
        await inFolder.getByTestId(`preset-${ids[2]}`).dragTo(inFolder.getByTestId(`preset-${ids[0]}`), { targetPosition: { x: 40, y: 5 } });
        want = before(ids, ids[2], ids[0]);
        ok('dragging a preset onto the top half of another drops it just above', JSON.stringify(await settleOrder(want)) === JSON.stringify(want) && JSON.stringify(sent.at(-1)) === JSON.stringify({ folderId: myFolder.id, ids: want }), JSON.stringify({ want, got: await order(), sent: sent.at(-1) }));
        ids = want;

        await inFolder.getByTestId(`preset-${ids[0]}`).dragTo(inFolder.getByTestId(`preset-${ids[1]}`), { targetPosition: { x: 40, y: Math.max(10, (rowBox?.height ?? 80) - 6) } });
        want = after(ids, ids[0], ids[1]);
        ok('...and onto the bottom half drops it just below', JSON.stringify(await settleOrder(want)) === JSON.stringify(want) && JSON.stringify(sent.at(-1)) === JSON.stringify({ folderId: myFolder.id, ids: want }), JSON.stringify({ want, got: await order(), sent: sent.at(-1) }));
        ids = want;

        const count = sent.length;
        await inFolder.getByTestId(`preset-${ids[1]}`).dragTo(inFolder.getByTestId(`preset-${ids[1]}`), { targetPosition: { x: 40, y: 5 } });
        await sleep(400);
        ok('dropping a preset on itself changes nothing', sent.length === count && JSON.stringify(await order()) === JSON.stringify(ids));
        await page.screenshot({ path: `${SHOTS}${ENGINE}-schedule-presets-order.png` });
      } else {
        console.log('  (dragging to a spot is checked in Chromium; the buttons are checked here)');
      }
      await page.unroute('**/api/presets/reorder');

      // A save that the server turns down puts the list back as it really is, and says why.
      await page.reload(); // the clicks above were intercepted and never saved: start from what the server really has
      await settle(page);
      await panel.getByTestId('new-folder').waitFor({ timeout: 10000 });
      await page.route('**/api/presets/reorder', route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Putting presets in order needs one small database update first.', code: 'ORDER_NOT_READY' }) }));
      const real = await order();
      await inFolder.getByTestId(`preset-${real[0]}`).getByTestId('preset-down').click();
      await page.getByText(/needs one small database update/i).first().waitFor({ timeout: 8000 });
      ok('if the save is refused, the coach is told and the list goes back to what is saved', JSON.stringify(await settleOrder(real)) === JSON.stringify(real), JSON.stringify({ real, got: await order() }));
      await page.unroute('**/api/presets/reorder');

      // The extra presets are no longer needed.
      for (const x of (await api(ctx, 'GET', '/api/presets')).json.presets.filter(p => p.name === `PW Order B ${stamp}` || p.name === `PW Order C ${stamp}`)) await api(ctx, 'DELETE', `/api/presets/${x.id}`);
      await page.reload();
      await settle(page);
      await panel.getByTestId('new-folder').waitFor({ timeout: 10000 });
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
  ok('test data created (TV, quotes, workout)', !!tvId && !!pin && (!!idA || ONLY.length > 0) && !!idB && !!sid, JSON.stringify({ tvId: !!tvId, pin: !!pin, idA: !!idA, idB: !!idB, sid: !!sid, mk: mk.status, wk: wk.status, got: mgot.status, list: JSON.stringify(mgot.json).slice(0, 400) }));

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

  await section(tvPage, '6a. TV sounds: nothing beeps by itself on the PIN screen or while idle', async () => {
    // Autoplay allowed, as on a kiosk or a TV set up for it: this is the case where a stray beep can actually be heard.
    const loud = await (ENGINE === 'webkit' ? webkit : chromium).launch({ args: ENGINE === 'chromium' ? ['--autoplay-policy=no-user-gesture-required'] : [] });
    try {
      const c = await loud.newContext({ viewport: { width: 1280, height: 720 }, ignoreHTTPSErrors: true });
      await c.addInitScript(() => {
        window.__tones = [];
        const Ctor = window.AudioContext;
        if (!Ctor) return;
        const make = Ctor.prototype.createOscillator;
        Ctor.prototype.createOscillator = function (...args) {
          window.__tones.push(Math.round(performance.now()));
          return make.apply(this, args);
        };
      });
      const mk2 = await api(ctx, 'POST', '/api/tvs', { name: `${tvName} quiet` });
      const tv2 = mk2.json?.tv?.id;
      if (tv2) created.tvs.push(tv2);
      ok('a second TV was made for the sound check', !!tv2 && !!mk2.json?.pin, JSON.stringify(mk2.json).slice(0, 160));
      const p = await c.newPage();
      const tones = () => p.evaluate(() => window.__tones.length);
      await p.goto(`${BASE}/tv`);
      await settle(p);
      const pinBox = p.getByLabel('Pairing PIN');
      await pinBox.waitFor({ timeout: 10000 });
      await sleep(5000);
      ok('the PIN screen is silent on its own', (await tones()) === 0, `${await tones()} tones`);
      await pinBox.click();
      await pinBox.pressSequentially('12', { delay: 200 });
      await sleep(600);
      ok('...and typing the PIN makes no sound (no beep on the first or second key or click)', (await tones()) === 0, `${await tones()} tones`);
      await pinBox.fill('');
      await pinBox.pressSequentially(mk2.json.pin, { delay: 25 });
      await p.getByRole('button', { name: /pair|connect|continue|start/i }).first().click();
      await pinBox.waitFor({ state: 'detached', timeout: 15000 });
      await sleep(1500);
      ok('pairing itself is silent', (await tones()) === 0, `${await tones()} tones`);
      await sleep(12000);
      ok('an idle TV stays silent', (await tones()) === 0, `${await tones()} tones`);
      await p.mouse.click(300, 300);
      await p.keyboard.press('ArrowDown');
      await p.keyboard.press('Enter');
      await sleep(800);
      ok('...even when someone clicks or presses buttons on it', (await tones()) === 0, `${await tones()} tones`);
      // The one beep that is meant to happen: a coach changes the volume, so they can hear the new level.
      const cur = (await api(ctx, 'GET', `/api/tvs/${tv2}/settings`)).json.settings;
      await api(ctx, 'PUT', `/api/tvs/${tv2}/settings`, { ...cur, sound: { ...cur.sound, volume: cur.sound.volume === 40 ? 60 : 40 } });
      for (let i = 0; i < 20 && (await tones()) === 0; i++) await sleep(500);
      await sleep(600);
      ok('changing the volume from a phone beeps once, at the new level (so the coach can hear it)', (await tones()) === 1, `${await tones()} tones`);
      await sleep(8000);
      ok('...and nothing after that', (await tones()) === 1, `${await tones()} tones`);
    } finally {
      await loud.close();
    }
  });

  await section(tvPage, '6b. TVs update themselves after a release (never mid-workout, never while in use, never in a loop)', async () => {
    const FAKE = `release-${stamp}`; // what the server will appear to say after a new release
    const stamped = async (page, glob) =>
      page.route(glob, async route => {
        const r = await route.fetch();
        await route.fulfill({ response: r, headers: { ...r.headers(), 'x-build-id': FAKE } });
      });
    const alive = async page => page.evaluate(() => window.__stay === true).catch(() => false); // false once the page has reloaded
    const mark = page => page.evaluate(() => { window.__stay = true; });

    const mk3 = await api(ctx, 'POST', '/api/tvs', { name: `${tvName} update` });
    if (mk3.json?.tv?.id) created.tvs.push(mk3.json.tv.id);
    const tv3 = mk3.json?.tv?.id;
    const up = await api(ctx, 'POST', '/api/sessions', {
      date: TODAY,
      startTime: null,
      team: `PW Update ${stamp}`,
      title: 'Update test',
      notes: '',
      plan: [blk('u1', 'work', 600, { label: 'Work', exercises: [{ name: 'Hold', reps: '60s', side: 'both' }] })],
    });
    ok('a second TV and a long workout were made for the update check', !!tv3 && !!mk3.json?.pin && !!up.json?.session?.id, JSON.stringify({ mk3: mk3.status, up: up.status }));

    // A TV sitting at the PIN screen (it makes no other request) asks which version is live, and reloads when it is a new one.
    const pinCtx = await browser.newContext({ viewport: { width: 1280, height: 720 }, ignoreHTTPSErrors: true });
    const pinPage = await pinCtx.newPage();
    // A paired TV, in its own browser window.
    const tvCtx3 = await browser.newContext({ viewport: { width: 1280, height: 720 }, ignoreHTTPSErrors: true });
    const p = await tvCtx3.newPage();
    try {
      await stamped(pinPage, '**/api/version');
      await pinPage.goto(`${BASE}/tv`);
      await pinPage.getByLabel('Pairing PIN').waitFor({ timeout: 10000 });
      await mark(pinPage);

      await p.goto(`${BASE}/tv`);
      await settle(p);
      await p.getByLabel('Pairing PIN').pressSequentially(mk3.json.pin, { delay: 25 });
      await p.getByRole('button', { name: /pair|connect|continue|start/i }).first().click();
      await p.getByLabel('Pairing PIN').waitFor({ state: 'detached', timeout: 15000 });
      await p.locator('.tv').first().waitFor({ timeout: 10000 });
      await stamped(p, '**/api/tv/state'); // from now on the server "says" a new version is live
      await mark(p);
      const t0 = Date.now();

      await sleep(9000);
      ok('a TV that was only just used does not reload at once (it waits for a quiet moment)', await alive(p));

      const started = await api(ctx, 'POST', `/api/tvs/${tv3}/command`, { type: 'start', sessionId: up.json.session.id });
      ok('a workout is started on it', started.status === 200, JSON.stringify(started.json).slice(0, 160));
      await sleep(Math.max(0, 33000 - (Date.now() - t0)));
      ok('while a workout is running it does not reload, even though it has been quiet for over 20 seconds and a new version is live', await alive(p));

      await api(ctx, 'POST', `/api/tvs/${tv3}/command`, { type: 'stop' });
      let reloaded = false;
      for (let i = 0; i < 40 && !reloaded; i++) {
        await sleep(500);
        reloaded = !(await alive(p));
      }
      ok('as soon as the workout is over the TV reloads itself onto the new version, with nobody touching it', reloaded);
      await p.locator('.tv').first().waitFor({ timeout: 15000 });
      await mark(p);
      await sleep(27000);
      ok('...and does not reload again and again (it tries a version once, then leaves it for ten minutes)', await alive(p));

      ok('a TV waiting at the PIN screen also reloads itself after a release', !(await alive(pinPage)));
    } finally {
      await pinCtx.close();
      await tvCtx3.close();
    }
  });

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
    const pos = async name => (await tvPage.getByText(name, { exact: true }).filter({ visible: true }).first().boundingBox())?.x ?? -1;
    ok('left-side exercise is left of the right-side exercise', (await pos('Single-leg RDL')) < (await pos('Split squat')));
    ok('the shared exercise appears under both sides', (await tvPage.getByText('Back Squat', { exact: true }).filter({ visible: true }).count()) === 2);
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
    const curEx = text => tvPage.locator('.tv-layer[data-role="cur"] .tv-exercise', { hasText: text });
    await curEx('Alpha Press').waitFor({ timeout: 12000 });
    await sleep(1800); // let the entrance finish

    // Where everything is right now: the layers' transforms (what the animation moves) and where the text really is on screen.
    const snap = () =>
      tvPage.evaluate(() => {
        const layer = role => document.querySelector(`.tv-layer[data-role="${role}"]`);
        const pose = el => {
          if (!el) return null;
          const cs = getComputedStyle(el);
          const m = new DOMMatrix(cs.transform);
          return { y: m.m42, scale: m.a, opacity: Number(cs.opacity), visibility: cs.visibility };
        };
        const box = el => {
          const r = el?.getBoundingClientRect();
          return r ? { top: r.top, bottom: r.bottom, left: r.left, width: r.width, height: r.height } : null;
        };
        const cur = layer('cur');
        const nxt = layer('next');
        const stage = document.querySelector('[data-testid="tv-stage"]');
        const line = document.querySelector('.tv-divider');
        const eyebrow = nxt?.querySelector('.tv-eyebrow');
        return {
          open: stage?.getAttribute('data-open') ?? null,
          stage: box(stage),
          cur: pose(cur),
          next: pose(nxt),
          curText: cur?.querySelector('.tv-exercise')?.textContent ?? '',
          curBox: box(cur?.querySelector('.tv-exercise')),
          curRepsBox: box(cur?.querySelector('.tv-reps')),
          nextText: nxt?.querySelector('.tv-exercise')?.textContent ?? '',
          nextBox: box(nxt?.querySelector('.tv-exercise')),
          nextRepsText: nxt?.querySelector('.tv-reps')?.textContent ?? '',
          nextRepsBox: box(nxt?.querySelector('.tv-reps')),
          eyebrowText: eyebrow?.textContent ?? '',
          eyebrowOpacity: eyebrow ? Number(getComputedStyle(eyebrow).opacity) : 0,
          eyebrowBox: box(eyebrow),
          lineOpacity: line ? Number(getComputedStyle(line).opacity) : 0,
          lineWidth: box(line?.querySelector('i'))?.width ?? 0,
          lineTop: box(line)?.top ?? 0,
          nextLayerText: nxt?.innerText.replace(/\s+/g, ' ').trim() ?? '',
          curLayerText: cur?.innerText.replace(/\s+/g, ' ') ?? '',
          pageText: document.body.innerText.replace(/\s+/g, ' '),
        };
      });

    const closed = await snap();
    const mid = b => (b ? (b.top + b.bottom) / 2 : 0);
    ok('with 30 seconds left the next block is not shown yet', closed.open === 'false' && closed.next && closed.next.opacity < 0.05 && closed.lineOpacity < 0.05, JSON.stringify({ open: closed.open, next: closed.next, line: closed.lineOpacity }));
    ok('...nothing of the next block is on the screen (the layer is hidden and holds no visible text)', closed.next?.visibility === 'hidden' && closed.nextLayerText === '' && closed.curLayerText.trim() === 'Alpha Press 5 x 5', JSON.stringify({ next: closed.nextLayerText, cur: closed.curLayerText }));
    ok("...and this block's exercise is at full size, in the middle of its area", closed.cur.scale > 0.99 && Math.abs(mid(closed.curBox) - (closed.stage.top + closed.stage.height / 2)) < closed.stage.height * 0.18, JSON.stringify({ cur: closed.cur, stage: closed.stage, box: closed.curBox }));
    await tvPage.screenshot({ path: `${SHOTS}${ENGINE}-tv-next-0-before.png` });

    // Film it: the current layer's size and position every ~30 ms while the preview opens, to prove it glides instead of jumping.
    const sampling = tvPage.evaluate(
      () =>
        new Promise(res => {
          const out = [];
          const t0 = performance.now();
          const id = setInterval(() => {
            const cur = document.querySelector('.tv-layer[data-role="cur"]');
            const nxt = document.querySelector('.tv-layer[data-role="next"]');
            if (cur && nxt) {
              const m = new DOMMatrix(getComputedStyle(cur).transform);
              out.push({ t: Math.round(performance.now() - t0), y: m.m42, s: m.a, no: Number(getComputedStyle(nxt).opacity), open: document.querySelector('[data-testid="tv-stage"]')?.getAttribute('data-open') });
            }
            if (performance.now() - t0 > 4500) {
              clearInterval(id);
              res(out);
            }
          }, 30);
        }),
    );
    await sleep(300);
    await api(ctx, 'POST', `/api/tvs/${tvId}/command`, { type: 'add', seconds: -15 }); // now 15 seconds left
    await tvPage.waitForFunction(() => document.querySelector('[data-testid="tv-stage"]')?.getAttribute('data-open') === 'true', null, { timeout: 8000 });
    await sleep(250);
    await tvPage.screenshot({ path: `${SHOTS}${ENGINE}-tv-next-1-early.png` });
    await sleep(350);
    await tvPage.screenshot({ path: `${SHOTS}${ENGINE}-tv-next-2-mid.png` });
    const samples = await sampling;
    const moving = samples.filter(s => s.open === 'true');
    const scales = moving.map(s => s.s);
    const ys = moving.map(s => s.y);
    const between = scales.filter(s => s < Math.max(...scales) - 0.01 && s > Math.min(...scales) + 0.01);
    ok('the current block shrinks as an animation: many in-between sizes, not a jump', between.length >= 12, `${between.length} in-between of ${scales.length} samples`);
    let biggestStep = 0;
    for (let i = 1; i < scales.length; i++) biggestStep = Math.max(biggestStep, Math.abs(scales[i] - scales[i - 1]));
    ok('...in small steps (no single frame changes the size by more than 8%)', biggestStep < 0.08, String(biggestStep));
    let wentBack = 0;
    for (let i = 1; i < scales.length; i++) if (scales[i] > scales[i - 1] + 0.002) wentBack++;
    for (let i = 1; i < ys.length; i++) if (ys[i] > ys[i - 1] + 0.5) wentBack++;
    ok('...and it only ever moves one way (up and smaller, no wobble)', wentBack === 0, String(wentBack));
    ok('...and the next block fades in gradually, after it has started moving', moving.some(s => s.no > 0.05 && s.no < 0.95), JSON.stringify(moving.filter((_, i) => i % 8 === 0).map(s => [s.t, +s.no.toFixed(2)])));

    await sleep(900);
    const open = await snap();
    await tvPage.screenshot({ path: `${SHOTS}${ENGINE}-tv-next-3-open.png` });
    ok('with 15 seconds left the preview is fully shown', open.open === 'true' && open.next.opacity > 0.98 && open.eyebrowOpacity > 0.98, JSON.stringify({ open: open.open, next: open.next, eyebrow: open.eyebrowOpacity }));
    ok("this block's exercise is now a little smaller (about three quarters)", open.cur.scale > 0.6 && open.cur.scale < 0.85, String(open.cur.scale));
    ok('...and has moved up to make room', open.curBox.top < closed.curBox.top - 20, `${closed.curBox.top} -> ${open.curBox.top}`);
    ok('a thin line has drawn in under it', open.lineOpacity > 0.9 && open.lineWidth > 150, JSON.stringify({ o: open.lineOpacity, w: open.lineWidth }));
    ok("the next block's exercise and reps are shown underneath, labelled", open.nextText === 'Beta Row' && open.nextRepsText === '8 each' && /next/i.test(open.eyebrowText) && /row/i.test(open.eyebrowText), JSON.stringify({ t: open.nextText, r: open.nextRepsText, e: open.eyebrowText }));
    ok('...below the line, which is below the current block', open.lineTop > open.curRepsBox.bottom && open.eyebrowBox.top > open.lineTop && open.nextBox.top > open.eyebrowBox.bottom - 1, JSON.stringify({ cur: open.curRepsBox.bottom, line: open.lineTop, eyebrow: open.eyebrowBox, next: open.nextBox.top }));
    ok('...nothing overlapping or cut off', open.nextBox.height > 0 && open.nextRepsBox.bottom < open.stage.top + open.stage.height + 1 && open.curBox.top >= open.stage.top - 1, JSON.stringify({ next: open.nextRepsBox, stage: open.stage }));
    ok('both blocks sit together in the middle of the area, not stuck to an edge', open.curBox.top - open.stage.top > 8 && open.stage.top + open.stage.height - open.nextRepsBox.bottom > 8, JSON.stringify({ above: open.curBox.top - open.stage.top, below: open.stage.top + open.stage.height - open.nextRepsBox.bottom }));

    // The coach's phone shows the same screen in a small card: it has no tall area to fill, so it must make its own room.
    {
      const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, storageState: await ctx.storageState(), ignoreHTTPSErrors: true });
      const phone = await phoneCtx.newPage();
      try {
        await phone.goto(`${BASE}/dashboard/control`);
        await phone.locator('.tv-layer[data-role="cur"] .tv-exercise', { hasText: 'Alpha Press' }).waitFor({ timeout: 15000 });
        await sleep(2200);
        const pm = await phone.evaluate(() => {
          const stage = document.querySelector('[data-testid="tv-stage"]');
          const box = el => {
            const r = el?.getBoundingClientRect();
            return r ? { top: r.top, bottom: r.bottom, right: r.right } : null;
          };
          const q = s => document.querySelector(s);
          return {
            stage: box(stage),
            cur: box(q('.tv-layer[data-role="cur"] .tv-reps')),
            eyebrow: box(q('.tv-layer[data-role="next"] .tv-eyebrow')),
            next: box(q('.tv-layer[data-role="next"] .tv-reps')),
            nextOpacity: Number(getComputedStyle(q('.tv-layer[data-role="next"]')).opacity),
            overflowX: document.documentElement.scrollWidth - window.innerWidth,
          };
        });
        await phone.screenshot({ path: `${SHOTS}${ENGINE}-remote-next-preview.png` });
        ok('on the phone remote the next block shows too, below the current one', pm.nextOpacity > 0.95 && pm.eyebrow.top > pm.cur.bottom - 1 && pm.next.top > pm.eyebrow.bottom - 1, JSON.stringify(pm));
        ok('...and fits inside its card without cutting anything off or scrolling sideways', pm.next.bottom <= pm.stage.bottom + 1 && pm.cur.top >= pm.stage.top - 1 && pm.overflowX <= 0, JSON.stringify(pm));
      } finally {
        await phoneCtx.close();
      }
    }

    // Moving on: the very same next-block layer glides into the main spot and grows to full size; the old one fades away.
    await tvPage.evaluate(() => {
      window.__nextLayer = document.querySelector('.tv-layer[data-role="next"]');
      window.__oldLayer = document.querySelector('.tv-layer[data-role="cur"]');
    });
    const handover = tvPage.evaluate(
      () =>
        new Promise(res => {
          const out = [];
          const t0 = performance.now();
          const id = setInterval(() => {
            const a = window.__nextLayer;
            const b = window.__oldLayer;
            const ma = new DOMMatrix(getComputedStyle(a).transform);
            out.push({ t: Math.round(performance.now() - t0), role: a.getAttribute('data-role'), y: ma.m42, s: ma.a, old: Number(getComputedStyle(b).opacity), oldRole: b.getAttribute('data-role') });
            if (performance.now() - t0 > 3000) {
              clearInterval(id);
              res(out);
            }
          }, 30);
        }),
    );
    await api(ctx, 'POST', `/api/tvs/${tvId}/command`, { type: 'next' });
    await tvPage.waitForFunction(() => window.__nextLayer?.getAttribute('data-role') === 'cur', null, { timeout: 8000 });
    await sleep(300);
    await tvPage.screenshot({ path: `${SHOTS}${ENGINE}-tv-next-4-handover.png` });
    const frames = (await handover).filter(f => f.role === 'cur');
    const grow = frames.map(f => f.s);
    ok('when the block changes, the next block glides up into the main spot (the same element, not a new one)', frames.length >= 12 && grow.filter(s => s > Math.min(...grow) + 0.01 && s < 0.995).length >= 8, `${frames.length} frames, scales ${grow.filter((_, i) => i % 6 === 0).map(s => s.toFixed(2))}`);
    ok('...growing from about nine tenths to full size, moving one way only', Math.min(...grow) < 0.95 && grow[grow.length - 1] > 0.99 && grow.every((s, i) => i === 0 || s >= grow[i - 1] - 0.002), `${Math.min(...grow)} -> ${grow[grow.length - 1]}`);
    ok('...while the old block fades away', frames.some(f => f.old < 0.9 && f.old > 0.1) && frames[frames.length - 1].old < 0.02 && frames[frames.length - 1].oldRole === 'prev', JSON.stringify(frames.filter((_, i) => i % 8 === 0).map(f => [f.t, +f.old.toFixed(2)])));
    await sleep(1200);
    const second = await snap();
    ok('...and arrives in the middle at full size, with the preview closed again until it is time', second.curText === 'Beta Row' && second.cur.scale > 0.99 && second.open === 'false' && Math.abs(mid(second.curBox) - (second.stage.top + second.stage.height / 2)) < second.stage.height * 0.18, JSON.stringify({ t: second.curText, cur: second.cur, open: second.open }));
    ok('...and the old block is gone from the page', !second.pageText.includes('Alpha Press'), second.pageText.slice(0, 200));
    await api(ctx, 'POST', `/api/tvs/${tvId}/command`, { type: 'next' });
    await curEx('Gamma Curl').waitFor({ timeout: 8000 });
    await sleep(1300);
    ok('on the last block there is nothing to preview', (await tvPage.locator('.tv-layer[data-role="next"]').count()) === 0);
    ok('...and it sits alone in the middle', (await snap()).cur.scale > 0.99);

    // Per TV: switched off, nothing is shown, even with seconds to go.
    await api(ctx, 'POST', `/api/tvs/${tvId}/command`, { type: 'restart' });
    await setSettings({ nextPreview: { enabled: false, seconds: 20 } });
    await curEx('Alpha Press').waitFor({ timeout: 8000 });
    await api(ctx, 'POST', `/api/tvs/${tvId}/command`, { type: 'add', seconds: -20 });
    await sleep(2500);
    const off = await snap();
    ok('the preview can be switched off for a TV', off.open === 'false' && off.cur.scale > 0.99 && off.next?.visibility === 'hidden' && off.nextLayerText === '', JSON.stringify({ open: off.open, scale: off.cur.scale }));

    // The "exercises first" layout puts the exercises under a smaller timer instead of beside it: same animation, different shape.
    await setSettings({ layout: 'exercise', nextPreview: { enabled: true, seconds: 20 } });
    await api(ctx, 'POST', `/api/tvs/${tvId}/command`, { type: 'restart' });
    await curEx('Alpha Press').waitFor({ timeout: 8000 });
    await api(ctx, 'POST', `/api/tvs/${tvId}/command`, { type: 'add', seconds: -15 });
    await tvPage.waitForFunction(() => document.querySelector('[data-testid="tv-stage"]')?.getAttribute('data-open') === 'true', null, { timeout: 8000 });
    await sleep(2200);
    const ex = await snap();
    await tvPage.screenshot({ path: `${SHOTS}${ENGINE}-tv-next-5-exercise-layout.png` });
    const view = tvPage.viewportSize();
    ok('"exercises first" layout: the next block shows under the current one, fully inside the screen', ex.next.opacity > 0.98 && ex.nextText === 'Beta Row' && ex.eyebrowBox.top > ex.curRepsBox.bottom - 1 && ex.nextRepsBox.bottom < view.height - 40 && ex.curBox.top > 0, JSON.stringify({ cur: ex.curBox, eyebrow: ex.eyebrowBox, next: ex.nextRepsBox, h: view.height }));
    await setSettings({ layout: 'split', nextPreview: { enabled: true, seconds: 20 } });

    // Many computers, phones and TV browsers have "reduce motion" switched on. This is a wall display that has to animate
    // regardless, so with that setting on the next block must still fade in and the current one must still glide.
    await tvPage.emulateMedia({ reducedMotion: 'reduce' });
    await api(ctx, 'POST', `/api/tvs/${tvId}/command`, { type: 'restart' });
    await curEx('Alpha Press').waitFor({ timeout: 8000 });
    await sleep(1800);
    const reduced = tvPage.evaluate(
      () =>
        new Promise(res => {
          const out = [];
          const t0 = performance.now();
          const id = setInterval(() => {
            const cur = document.querySelector('.tv-layer[data-role="cur"]');
            const nxt = document.querySelector('.tv-layer[data-role="next"]');
            if (cur && nxt) out.push({ s: new DOMMatrix(getComputedStyle(cur).transform).a, no: Number(getComputedStyle(nxt).opacity) });
            if (performance.now() - t0 > 3500) {
              clearInterval(id);
              res(out);
            }
          }, 30);
        }),
    );
    await sleep(300);
    await api(ctx, 'POST', `/api/tvs/${tvId}/command`, { type: 'add', seconds: -15 });
    const rm = await reduced;
    ok('with "reduce motion" switched on, the next block still fades in gradually (not instantly)', rm.filter(s => s.no > 0.05 && s.no < 0.95).length >= 5, `${rm.filter(s => s.no > 0.05 && s.no < 0.95).length} in-between frames of ${rm.length}`);
    ok('...and the current block still glides up and smaller', rm.filter(s => s.s < 0.99 && s.s > 0.76).length >= 8, `${rm.filter(s => s.s < 0.99 && s.s > 0.76).length} in-between frames`);
    await tvPage.emulateMedia({ reducedMotion: null });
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
      // Under an hour it reads m:ss, over an hour h:mm:ss (this test's own 3:30 PM workouts can be the next one, so both are fine).
      const countdown = tvPage.getByTestId('idle-countdown');
      const counting = async () => /Next up/i.test((await countdown.innerText().catch(() => '')) ?? '') && /\d+:\d{2}(:\d{2})?\s*$/.test(((await countdown.innerText().catch(() => '')) ?? '').trim());
      let shownCountdown = false;
      for (let i = 0; i < 35 && !(shownCountdown = await counting()); i++) await sleep(400);
      ok('the idle screen counts down to the next workout', shownCountdown);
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

  await section(tvPage, '7e. 1 minute warning: the phone warns the coaches and the TV stays quiet', async () => {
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

    await page.goto(`${BASE}/dashboard/control?tv=${tvId}`);
    await settle(page);
    const warn = page.getByTestId('switch-warning');
    const sw = page.getByTestId('switch-groups');
    await warn.waitFor({ timeout: 12000 });
    ok('the phone Remote has a 1 minute warning button while a workout runs', (await warn.isVisible()) && /1 minute warning/i.test(await warn.innerText()));
    const wb = await warn.boundingBox();
    const sb = await sw.boundingBox();
    ok('...above Switch groups (the warning comes first), which stays the biggest button', !!wb && !!sb && wb.y < sb.y && sb.height > wb.height && Math.abs(wb.width - sb.width) < 2, JSON.stringify({ wb, sb }));
    // This test workout has no groups, so the page says nobody would be warned; with coaches it says the TV is left alone.
    ok('...and says what it will do', await page.getByText(/nobody would be warned|Tells the \d+ coach|Nothing changes on the TV/i).first().isVisible());
    await page.screenshot({ path: `${SHOTS}${ENGINE}-remote-warning.png` });

    await tvPage.evaluate(() => void (window.__beeps = []));
    const [res] = await Promise.all([page.waitForResponse(r => r.url().includes(`/api/tvs/${tvId}/switch-warning`) && r.request().method() === 'POST'), warn.click()]);
    ok('pressing it succeeds', res.status() === 200, String(res.status()));
    await page.getByText(/nobody was warned|no phones were warned|turned off|Warned \d+ coach/).first().waitFor({ timeout: 8000 });
    ok('...and tells you what happened', true);
    ok('...then pauses for a moment, so a double tap cannot warn everyone twice', await warn.isDisabled());

    await sleep(2000);
    const seen = await tvPage.evaluate(() => window.__beeps ?? []);
    ok('the TV shows no SWITCH GROUPS banner for a warning', (await tvPage.getByTestId('tv-switch').count()) === 0);
    ok('...and plays no switch alarm', seen.filter(b => b.freq === 1000 || b.freq === 1500).length === 0, JSON.stringify(seen));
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
    ok('the 1-minute switch warning has its own switch: push only, on to start with', (await sw('switchWarning', 'email').count()) === 0 && (await checked('switchWarning', 'push')));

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
    ok('"Just the essentials" keeps the morning schedule, group alerts and security notice, and nothing noisy', ess.morning.push && ess.morning.email && ess.switchGroups.push && ess.switchWarning.push && ess.groupAssigned.push && ess.passwordChanged.email && !ess.workoutAdded.push && !ess.quotesChanged.push && !ess.peopleChanged.push);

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
    await db.from('ath_group_presets').delete().eq('created_by', created.userId); // coach presets (ignored if the table is not there yet)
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
