#!/usr/bin/env node
/**
 * End-to-end test: drives a RUNNING copy of the app (default http://localhost:3100) and the PREVIEW database.
 *
 *   RESEND_API_KEY= npm run dev -- -p 3100      # in one terminal (email disabled so no real mail is sent)
 *   npm run test:e2e                            # in another
 *
 * It creates a throwaway admin, sessions, TVs and messages, tries to break the security rules, checks that data is
 * encrypted at rest, and deletes everything it created. It refuses to touch the production database.
 */
import http from 'node:http';
import { createClient } from '@supabase/supabase-js';
import bcrypt from 'bcryptjs';
import { blindIndex, encryptField } from '../../scripts/admin-crypto.mjs';

process.loadEnvFile('.env.local');

/**
 * Push notification checks (section 9b) need a fake OneSignal. To run them, start the app pointed at this fake:
 *
 *   ONESIGNAL_API_URL=http://127.0.0.1:3199 ONESIGNAL_APP_ID=00000000-0000-4000-8000-0000000000aa \
 *   ONESIGNAL_REST_API_KEY=e2e-test-key RESEND_API_KEY= npm run dev -- -p 3100
 *   PUSH_MOCK_PORT=3199 npm run test:e2e
 *
 * Without PUSH_MOCK_PORT the script only checks the "push is not set up" behaviour.
 */
const PUSH_PORT = Number(process.env.PUSH_MOCK_PORT || 0);
const PUSH_KEY = process.env.ONESIGNAL_REST_API_KEY || 'e2e-test-key';
const PUSH_APP_ID = process.env.ONESIGNAL_APP_ID || '00000000-0000-4000-8000-0000000000aa'; // the same fake id the README starts the app with
const pushHits = [];
let pushMode = 'ok'; // 'ok' | 'nodevice' | 'error'
const pushServer = PUSH_PORT
  ? http
      .createServer((req, res) => {
        let raw = '';
        req.on('data', c => (raw += c));
        req.on('end', () => {
          let body = null;
          try {
            body = JSON.parse(raw);
          } catch {
            /* not JSON */
          }
          pushHits.push({ method: req.method, url: req.url, auth: req.headers.authorization, body });
          const send = (code, obj) => {
            res.writeHead(code, { 'content-type': 'application/json' });
            res.end(JSON.stringify(obj));
          };
          // "View user": the devices OneSignal has for a person (the push address is in there, and must never reach the browser).
          if (req.method === 'GET' && /\/users\/by\/external_id\//.test(req.url ?? '')) {
            if (pushMode === 'nodevice') return send(404, { errors: [{ title: 'No user with this external_id found' }] });
            if (pushMode === 'error') return send(401, { errors: ['Invalid REST API key'] });
            return send(200, {
              identity: { external_id: 'someone' },
              subscriptions: [
                { id: 'sub-mock-1', type: 'ChromePush', token: 'https://fcm.example.invalid/SECRET-PUSH-ADDRESS', enabled: true, notification_types: 1, device_model: 'Linux armv81', device_os: 'Android 14', sdk: '160000' },
                { id: 'sub-mock-mail', type: 'Email', token: 'someone@example.invalid', enabled: true },
              ],
            });
          }
          if (pushMode === 'nodevice') send(200, { id: '', errors: { invalid_aliases: { external_id: ['x'] } } });
          else if (pushMode === 'error') send(401, { errors: ['Invalid REST API key'] });
          else send(200, { id: `mock-${pushHits.length}` });
        });
      })
      .listen(PUSH_PORT, '127.0.0.1')
  : null;

const BASE = process.env.E2E_BASE ?? 'http://localhost:3100';
const ORIGIN = new URL(BASE).origin;
if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(ORIGIN)) throw new Error('E2E only runs against localhost');
if (process.env.PREVIEW_SUPABASE_URL === process.env.SUPABASE_URL) throw new Error('Refusing to run: preview and production URLs match');

const env = process.env;
const db = createClient(env.PREVIEW_SUPABASE_URL, env.PREVIEW_SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
const startedAt = new Date(Date.now() - 2000).toISOString();

let passed = 0;
let failed = 0;
const failures = [];
function check(name, ok, detail = '') {
  if (ok) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    failures.push(name);
    console.log(`  ✗ ${name} ${detail ? `\n      -> ${detail}` : ''}`);
  }
}
const section = t => console.log(`\n${t}`);
const show = r => `HTTP ${r.status} ${JSON.stringify(r.json ?? r.text.slice(0, 160))}`;

class Client {
  constructor() {
    this.cookies = new Map();
  }
  cookieHeader() {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  }
  async req(method, path, { body, headers = {}, origin = true, rawBody, contentType } = {}) {
    const h = { ...headers };
    if (origin) h.Origin = ORIGIN; // a browser adds this to same-origin POSTs
    if (body !== undefined || rawBody !== undefined) h['Content-Type'] = contentType ?? 'application/json';
    const cookie = this.cookieHeader();
    if (cookie) h.Cookie = cookie;
    const res = await fetch(BASE + path, {
      method,
      headers: h,
      body: rawBody !== undefined ? rawBody : body !== undefined ? JSON.stringify(body) : undefined,
      redirect: 'manual',
    });
    const setCookie = res.headers.getSetCookie?.() ?? [];
    for (const sc of setCookie) {
      const [pair] = sc.split(';');
      const i = pair.indexOf('=');
      const name = pair.slice(0, i);
      const val = pair.slice(i + 1);
      if (val === '' || /max-age=0/i.test(sc) || /expires=thu, 01 jan 1970/i.test(sc)) this.cookies.delete(name);
      else this.cookies.set(name, val);
    }
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    return { status: res.status, json, text, headers: res.headers, setCookie };
  }
  get = (p, o) => this.req('GET', p, o);
  post = (p, body, o) => this.req('POST', p, { body: body ?? {}, ...o });
  put = (p, body, o) => this.req('PUT', p, { body, ...o });
  patch = (p, body, o) => this.req('PATCH', p, { body, ...o });
  del = (p, o) => this.req('DELETE', p, o);
}

const stamp = Date.now().toString(36);
const created = { users: [], sessions: [], tvs: [], messages: [] };

async function insertUser({ username, name, email, password, mustChange = true }) {
  const { data, error } = await db
    .from('ath_users')
    .insert({
      username_idx: blindIndex(username, 'username', env.BLIND_INDEX_SECRET),
      username_enc: encryptField(username, 'ath_users.username', env.ENCRYPTION_KEY),
      full_name_enc: encryptField(name, 'ath_users.full_name', env.ENCRYPTION_KEY),
      email_enc: encryptField(email, 'ath_users.email', env.ENCRYPTION_KEY),
      email_idx: blindIndex(email, 'email', env.BLIND_INDEX_SECRET),
      password_hash: await bcrypt.hash(password, 12),
      must_change_password: mustChange,
      digest_enabled: false,
    })
    .select('id')
    .single();
  if (error) throw new Error(`could not create test user: ${error.message}`);
  created.users.push(data.id);
  return data.id;
}

const todayChicago = () => {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const g = t => p.find(x => x.type === t).value;
  return `${g('year')}-${g('month')}-${g('day')}`;
};
const addDays = (ymd, n) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

const blk = (id, kind, seconds, extra = {}) => ({ type: 'block', id, label: '', kind, seconds, ...extra });
const PLAN = [
  blk('b1', 'prep', 10, { label: 'Get ready' }),
  { type: 'group', id: 'g1', label: 'Set', repeat: 3, children: [blk('b2', 'work', 40, { exercises: [{ name: 'Back Squat', reps: '5 x 5', side: 'both' }, { name: 'Single-leg RDL', reps: '8 each', side: 'left' }, { name: 'Split squat', reps: '8 each', side: 'right' }], notes: 'Drive through the floor' }), blk('b3', 'rest', 20)] },
];

async function main() {
  const TODAY = todayChicago();
  const ADMIN = { username: `e2e.admin.${stamp}`, name: 'E2E Admin', email: `e2e.admin.${stamp}@example.invalid`, temp: 'Temp-Pass-9xQz' };
  const NEWPASS = 'Strong-Pass-4829';
  await insertUser({ ...ADMIN, password: ADMIN.temp });

  // ───────────────────────────────────────────────────────────────────────────
  section('1. Public surface and security headers');
  const anon = new Client();
  let r = await anon.get('/api/users');
  check('anonymous API call is rejected (401)', r.status === 401 && r.json?.code === 'UNAUTHENTICATED', show(r));
  r = await anon.get('/dashboard');
  check('anonymous /dashboard redirects to /login', r.status >= 300 && r.status < 400 && /\/login$/.test(r.headers.get('location') ?? ''), `HTTP ${r.status} -> ${r.headers.get('location')}`);
  r = await anon.get('/login');
  const csp = r.headers.get('content-security-policy') ?? '';
  check('login page loads', r.status === 200, `HTTP ${r.status}`);
  check('CSP has a per-request nonce and blocks framing', /script-src[^;]*'nonce-[A-Za-z0-9+/=]+'/.test(csp) && /frame-ancestors 'none'/.test(csp) && /object-src 'none'/.test(csp), csp);
  check('security headers are set', r.headers.get('x-frame-options') === 'DENY' && r.headers.get('x-content-type-options') === 'nosniff' && !!r.headers.get('strict-transport-security') && !!r.headers.get('permissions-policy') && !!r.headers.get('referrer-policy'));
  check('server does not advertise its framework (x-powered-by)', !r.headers.get('x-powered-by'));
  check('login page HTML carries the nonce on its scripts', /<script[^>]*nonce="/.test(r.text));
  r = await anon.get('/api/users');
  check('API responses are never cached', /no-store/.test(r.headers.get('cache-control') ?? ''), r.headers.get('cache-control'));
  r = await anon.get('/tv');
  check('TV page is reachable without a login (shows the PIN screen)', r.status === 200);
  r = await anon.get('/api/tv/state');
  check('unpaired TV state -> 401 NOT_PAIRED', r.status === 401 && r.json?.code === 'NOT_PAIRED', show(r));
  r = await anon.get('/api/tv/info');
  check('unpaired TV info -> 401', r.status === 401, show(r));
  r = await anon.post('/api/tv/command', { type: 'pause' });
  check('unpaired TV command -> 401', r.status === 401, show(r));
  r = await anon.get('/api/cron/digest', { origin: false });
  check('cron route without the secret -> 401', r.status === 401, show(r));
  r = await anon.get('/api/cron/digest', { origin: false, headers: { Authorization: 'Bearer wrong' } });
  check('cron route with a wrong secret -> 401', r.status === 401, show(r));

  section('1b. Which version is live (TVs reload themselves after a release)');
  {
    const v = await anon.get('/api/version');
    const build = v.headers.get('x-build-id');
    check('anyone can ask which version is live, and the answer is just an id', v.status === 200 && typeof v.json?.build === 'string' && v.json.build.length > 0 && Object.keys(v.json).length === 1, show(v));
    check('every answer from the API carries the same version id in a header', !!build && build === v.json?.build, `${build} vs ${v.json?.build}`);
    const refused = await anon.get('/api/me');
    check('...including a refusal (401 for someone not signed in)', refused.status === 401 && refused.headers.get('x-build-id') === build, `${refused.status} ${refused.headers.get('x-build-id')}`);
    const gone = await anon.get('/api/tv/state');
    check('...and the TV state poll (the one an open TV makes every second or two)', gone.headers.get('x-build-id') === build, `${gone.status} ${gone.headers.get('x-build-id')}`);
    check('the version answer is never cached', /no-store/.test(v.headers.get('cache-control') ?? ''), v.headers.get('cache-control') ?? '');
  }

  section('2. CSRF and input hardening');
  r = await anon.req('POST', '/api/auth/login', { body: { username: 'a', password: 'b' }, origin: false, headers: { Origin: 'https://evil.example' } });
  check('cross-origin POST is blocked (403)', r.status === 403, show(r));
  r = await anon.req('POST', '/api/auth/login', { body: { username: 'a', password: 'b' }, origin: false });
  check('POST with no origin signal is blocked (403)', r.status === 403, show(r));
  r = await anon.req('POST', '/api/auth/login', { body: { username: 'a', password: 'b' }, headers: { 'Sec-Fetch-Site': 'cross-site' } });
  check('Sec-Fetch-Site: cross-site is blocked (403)', r.status === 403, show(r));
  r = await anon.req('POST', '/api/auth/login', { rawBody: 'username=a&password=b', contentType: 'application/x-www-form-urlencoded' });
  check('form-encoded body is refused (415)', r.status === 415, show(r));
  r = await anon.post('/api/auth/login', { username: 'a', password: 'b', admin: true });
  check('unknown JSON fields are rejected (400)', r.status === 400, show(r));
  r = await anon.req('POST', '/api/auth/login', { rawBody: '{not json', contentType: 'application/json' });
  check('malformed JSON -> 400, not a crash', r.status === 400, show(r));

  section('3. Sign-in, rate limiting and the forced password change');
  const unknownMsg = (await anon.post('/api/auth/login', { username: `ghost.${stamp}`, password: 'whatever-123' })).json?.error;
  r = await anon.post('/api/auth/login', { username: ADMIN.username, password: 'wrong-password-1' });
  check('wrong password -> 401', r.status === 401, show(r));
  check('wrong password and unknown user give the SAME message (no username leak)', r.json?.error === unknownMsg, `${r.json?.error} vs ${unknownMsg}`);
  const limited = new Client();
  let last;
  for (let i = 0; i < 6; i++) last = await limited.post('/api/auth/login', { username: `lockout.${stamp}`, password: 'nope-nope-1' });
  check('6th wrong attempt for one username -> 429', last.status === 429, show(last));

  // Behind Cloudflare every visitor reaches the app from a shared Cloudflare address and the real visitor is in cf-connecting-ip.
  // (In production Vercel fills in x-real-ip with the Cloudflare address; here the test sets both by hand.) The 20-per-visitor
  // limit must count the visitor, not Cloudflare, and a header forged by someone who skipped Cloudflare must not be believed.
  const rnd = () => 1 + Math.floor(Math.random() * 250);
  const wrongLogin = (n, headers) => anon.req('POST', '/api/auth/login', { body: { username: `ipcheck.${stamp}.${n}`, password: 'nope-nope-1' }, headers });
  const viaCloudflare = visitor => ({ 'x-real-ip': '172.64.9.9', 'cf-connecting-ip': visitor });
  const attacker = `198.51.${rnd()}.${rnd()}`;
  for (let i = 0; i < 20; i++) await wrongLogin(i, viaCloudflare(attacker));
  r = await wrongLogin('a', viaCloudflare(attacker));
  check('20 wrong sign-ins from one visitor behind Cloudflare -> that visitor is slowed down (429)', r.status === 429, show(r));
  r = await wrongLogin('b', viaCloudflare(`198.51.${rnd()}.${rnd()}`));
  check('a different visitor behind the same Cloudflare address is NOT locked out (401, not 429)', r.status === 401, show(r));
  const direct = `192.0.2.${rnd()}`; // not a Cloudflare address, so the cf-connecting-ip header below is a forgery
  for (let i = 0; i < 20; i++) await wrongLogin(`f${i}`, { 'x-real-ip': direct, 'cf-connecting-ip': `198.51.${rnd()}.${rnd()}` });
  r = await wrongLogin('g', { 'x-real-ip': direct, 'cf-connecting-ip': `198.51.${rnd()}.${rnd()}` });
  check('a forged Cloudflare header does not give a fresh allowance (still 429)', r.status === 429, show(r));

  const admin = new Client();
  r = await admin.post('/api/auth/login', { username: ADMIN.username, password: ADMIN.temp });
  check('login with the temporary password works', r.status === 200 && r.json?.mustChangePassword === true, show(r));
  const sc = r.setCookie.join(' | ');
  check('session cookie is HttpOnly and SameSite=Lax', /httponly/i.test(sc) && /samesite=lax/i.test(sc), sc);
  const oldCookies = new Map(admin.cookies);

  r = await admin.get('/api/users');
  check('temporary-password session cannot use the API (403)', r.status === 403 && r.json?.code === 'PASSWORD_CHANGE_REQUIRED', show(r));
  r = await admin.get('/dashboard');
  check('temporary-password session is redirected to /change-password', r.status >= 300 && r.status < 400 && /\/change-password$/.test(r.headers.get('location') ?? ''), `HTTP ${r.status} -> ${r.headers.get('location')}`);
  r = await admin.get('/change-password');
  check('change-password page renders', r.status === 200, `HTTP ${r.status}`);

  r = await admin.post('/api/auth/change-password', { currentPassword: ADMIN.temp, newPassword: 'abc' });
  check('a 3-character password is rejected (minimum is 4)', r.status === 400, show(r));
  r = await admin.post('/api/auth/change-password', { currentPassword: ADMIN.temp, newPassword: 'x'.repeat(80) });
  check('a password over 72 bytes is rejected (bcrypt would truncate it)', r.status === 400, show(r));
  r = await admin.post('/api/auth/change-password', { currentPassword: ADMIN.temp, newPassword: ADMIN.temp });
  check('reusing the temporary password rejected', r.status === 400, show(r));
  r = await admin.post('/api/auth/change-password', { currentPassword: 'not-the-password', newPassword: NEWPASS });
  check('wrong current password rejected', r.status === 400, show(r));
  r = await admin.post('/api/auth/change-password', { currentPassword: ADMIN.temp, newPassword: NEWPASS });
  check('valid new password accepted', r.status === 200, show(r));
  const staleJar = new Client();
  staleJar.cookies = oldCookies;
  r = await staleJar.get('/api/me');
  check('the OLD session stops working after a password change', r.status === 401, show(r));
  r = await admin.get('/api/me');
  check('this device stays signed in with a fresh session', r.status === 200 && r.json?.user?.username === ADMIN.username, show(r));
  // The same OLD cookie held by another browser is still correctly signed, but the database no longer accepts it. The dashboard
  // sends it to /login, so /login must show the form. If it redirected back, Safari would stop with "too many redirects".
  r = await staleJar.get('/dashboard');
  check('the OLD session is sent from the dashboard to /login', r.status >= 300 && r.status < 400 && /\/login$/.test(r.headers.get('location') ?? ''), `HTTP ${r.status} -> ${r.headers.get('location')}`);
  r = await staleJar.get('/login');
  check('and /login then shows the sign-in form, not a redirect back (no redirect loop)', r.status === 200 && /Welcome back/.test(r.text), `HTTP ${r.status} -> ${r.headers.get('location')}`);
  r = await admin.get('/change-password');
  check('/change-password no longer applies once a real password is set', r.status >= 300 && r.status < 400, `HTTP ${r.status}`);
  r = await admin.get('/login');
  check('a really signed-in person opening /login is sent straight to the dashboard', r.status >= 300 && r.status < 400 && /\/dashboard$/.test(r.headers.get('location') ?? ''), `HTTP ${r.status} -> ${r.headers.get('location')}`);
  r = await admin.get('/dashboard');
  check('dashboard renders for a signed-in person', r.status === 200 && /MHS Athletics Hub/.test(r.text), `HTTP ${r.status}`);
  for (const p of ['/dashboard/schedule', '/dashboard/control', '/dashboard/tvs', '/dashboard/messages', '/dashboard/users', '/dashboard/settings']) {
    const pr = await admin.get(p);
    check(`page ${p} renders`, pr.status === 200, `HTTP ${pr.status}`);
  }

  section('4. People: create, safeguards, reset, deactivate, delete');
  const coachName = `e2e.coach.${stamp}`;
  r = await admin.post('/api/users', { fullName: 'E2E Coach', email: `${coachName}@example.invalid`, username: 'x', credentials: {} });
  check('invalid username rejected', r.status === 400, show(r));
  r = await admin.post('/api/users', { fullName: 'E2E Coach', email: 'not-an-email', username: coachName, credentials: {} });
  check('invalid email rejected', r.status === 400, show(r));
  r = await admin.post('/api/users', { fullName: 'E2E Coach', email: `${coachName}@example.invalid`, username: coachName, credentials: { mode: 'temp', emailLogin: false } });
  const emailOff = r.status === 200 && r.json?.emailSent === false && !!r.json?.tempPassword;
  check('new person created (email disabled in this test, so the temp password is handed back)', emailOff, show(r));
  const coachId = r.json?.user?.id;
  if (coachId) created.users.push(coachId);
  const coachTemp = r.json?.tempPassword;
  check('temp password has the readable format', /^[A-Za-z2-9]{4}-[A-Za-z2-9]{4}-[A-Za-z2-9]{4}$/.test(coachTemp ?? ''), coachTemp);
  r = await admin.post('/api/users', { fullName: 'Dup', email: `other.${coachName}@example.invalid`, username: coachName, credentials: {} });
  check('duplicate username -> 409', r.status === 409, show(r));
  r = await admin.post('/api/users', { fullName: 'Dup', email: `${coachName}@example.invalid`, username: `dup.${stamp}`, credentials: {} });
  check('duplicate email -> 409', r.status === 409, show(r));

  if (coachId) {
    const coach = new Client();
    r = await coach.post('/api/auth/login', { username: coachName.toUpperCase(), password: coachTemp });
    check('the new person can sign in (username is not case sensitive)', r.status === 200 && r.json?.mustChangePassword === true, show(r));
    r = await coach.post('/api/auth/change-password', { currentPassword: coachTemp, newPassword: 'gym1' });
    check('new person sets their own password (a simple 4-character one is accepted)', r.status === 200, show(r));
    r = await new Client().post('/api/auth/login', { username: coachName, password: 'gym1' });
    check('and can then sign in with that simple password', r.status === 200 && r.json?.mustChangePassword === false, show(r));
    r = await coach.get('/api/users');
    check('every person is a full admin (can list people)', r.status === 200 && r.json?.users?.length >= 2, show(r));

    r = await admin.patch(`/api/users/${coachId}`, { fullName: 'E2E Coach Renamed' });
    check('edit a person', r.status === 200 && r.json?.user?.fullName === 'E2E Coach Renamed', show(r));
    r = await admin.post(`/api/users/${coachId}/reset`);
    const resetTemp = r.json?.tempPassword;
    check('reset password returns a new temporary password', r.status === 200 && !!resetTemp, show(r));
    r = await coach.get('/api/me');
    check('reset signs the person out everywhere', r.status === 401, show(r));
    r = await admin.patch(`/api/users/${coachId}`, { active: false });
    check('deactivate a person', r.status === 200 && r.json?.user?.active === false, show(r));
    r = await new Client().post('/api/auth/login', { username: coachName, password: resetTemp });
    check('a deactivated person cannot sign in, even with the correct password', r.status === 401, show(r));
    r = await admin.patch(`/api/users/${coachId}`, { active: true });
    check('reactivate', r.status === 200 && r.json?.user?.active === true, show(r));
    r = await new Client().post('/api/auth/login', { username: coachName, password: resetTemp });
    check('a reactivated person can sign in again', r.status === 200, show(r));
  }

  // JacketOps-style password options
  const custom = `e2e.custom.${stamp}`;
  r = await admin.post('/api/users', { fullName: 'Custom', email: `${custom}@example.invalid`, username: custom, credentials: { mode: 'custom', password: 'abc' } });
  check('custom password under 4 characters rejected', r.status === 400, show(r));
  r = await admin.post('/api/users', { fullName: 'Custom', email: `${custom}@example.invalid`, username: custom, credentials: { mode: 'custom', password: 'ab12', requireChange: false, note: 'ignored' } });
  if (r.json?.user?.id) created.users.push(r.json.user.id);
  check('custom password (no forced change) creates the person; nothing is returned to show', r.status === 200 && !r.json?.tempPassword, show(r));
  r = await new Client().post('/api/auth/login', { username: custom, password: 'ab12' });
  check('they sign in straight away with the typed password (no forced change)', r.status === 200 && r.json?.mustChangePassword === false, show(r));
  const custom2 = `e2e.custom2.${stamp}`;
  r = await admin.post('/api/users', { fullName: 'Custom Two', email: `${custom2}@example.invalid`, username: custom2, credentials: { mode: 'custom', password: 'wxyz', requireChange: true, note: 'Ask Coach for help' } });
  if (r.json?.user?.id) created.users.push(r.json.user.id);
  const c2 = new Client();
  r = await c2.post('/api/auth/login', { username: custom2, password: 'wxyz' });
  check('custom password with "require change" forces a change at first sign-in', r.status === 200 && r.json?.mustChangePassword === true, show(r));
  r = await c2.get('/change-password');
  check('the administrator note is shown on the first-login screen', r.status === 200 && /Ask Coach for help/.test(r.text), `HTTP ${r.status}`);
  r = await admin.post('/api/users', { fullName: 'X', email: `x.${stamp}@example.invalid`, username: `x.${stamp}`, credentials: { mode: 'temp', surprise: 1 } });
  check('unknown password option rejected', r.status === 400, show(r));

  // change your own email in settings
  r = await admin.patch('/api/me', { email: `e2e.new.${stamp}@example.invalid` });
  check('a person can change their own email', r.status === 200 && r.json?.user?.email === `e2e.new.${stamp}@example.invalid`, show(r));
  r = await admin.patch('/api/me', { email: `${custom}@example.invalid` });
  check('changing to an email that is already used -> 409', r.status === 409, show(r));
  r = await admin.patch('/api/me', { email: 'not-an-email' });
  check('invalid email rejected', r.status === 400, show(r));

  const meId = (await admin.get('/api/me')).json?.user?.id;
  r = await admin.patch(`/api/users/${meId}`, { active: false });
  check('you cannot deactivate yourself', r.status === 400, show(r));
  r = await admin.del(`/api/users/${meId}`);
  check('you cannot delete yourself', r.status === 400, show(r));
  r = await admin.post(`/api/users/${meId}/reset`);
  check('you cannot reset your own password through the admin route', r.status === 400, show(r));
  r = await admin.patch('/api/users/not-a-uuid', { active: false });
  check('malformed user id -> 404', r.status === 404, show(r));
  r = await admin.patch('/api/users/00000000-0000-4000-8000-000000000000', { active: false });
  check('unknown user id -> 404', r.status === 404, show(r));
  r = await admin.patch(`/api/users/${coachId ?? meId}`, {});
  check('empty update rejected', r.status === 400, show(r));
  r = await admin.patch(`/api/users/${coachId ?? meId}`, { role: 'owner' });
  check('unknown field (role) rejected', r.status === 400, show(r));
  if (coachId) {
    r = await admin.del(`/api/users/${coachId}`);
    check('delete a person', r.status === 200, show(r));
  }

  section('5. Workouts and the schedule');
  const sessionBody = { date: TODAY, startTime: '15:30', team: `Varsity Football ${stamp}`, title: 'Lower body strength', notes: 'Bring wraps', plan: PLAN };
  r = await admin.post('/api/sessions', { ...sessionBody, plan: [blk('z', 'work', 0)] });
  check('timed block with 0 seconds rejected', r.status === 400, show(r));
  let deep = blk('d', 'work', 5);
  for (let i = 0; i < 4; i++) deep = { type: 'group', id: `dg${i}`, repeat: 2, children: [deep] };
  r = await admin.post('/api/sessions', { ...sessionBody, plan: [deep] });
  check('over-nested plan rejected', r.status === 400, show(r));
  r = await admin.post('/api/sessions', { ...sessionBody, plan: [{ type: 'group', id: 'huge', repeat: 99, children: [{ type: 'group', id: 'h2', repeat: 99, children: [blk('h3', 'work', 1)] }] }] });
  check('plan that would expand to thousands of steps rejected', r.status === 400, show(r));
  r = await admin.post('/api/sessions', { ...sessionBody, extra: 1 });
  check('unknown field rejected', r.status === 400, show(r));
  r = await admin.post('/api/sessions', { ...sessionBody, date: '2026-02-31' });
  check('impossible date rejected', r.status === 400, show(r));
  r = await admin.post('/api/sessions', { ...sessionBody, startTime: '25:99' });
  check('invalid time rejected', r.status === 400, show(r));
  r = await admin.post('/api/sessions', { ...sessionBody, team: '  ' });
  check('blank team rejected', r.status === 400, show(r));
  r = await admin.post('/api/sessions', { ...sessionBody, title: 'x'.repeat(500) });
  check('oversized title rejected', r.status === 400, show(r));

  r = await admin.post('/api/sessions', sessionBody);
  check('create a workout', r.status === 200 && !!r.json?.session?.id, show(r));
  const sid = r.json?.session?.id;
  if (sid) created.sessions.push(sid);
  r = await admin.post('/api/sessions', { ...sessionBody, startTime: null, team: `Volleyball ${stamp}`, title: 'Plyo day' });
  const sid2 = r.json?.session?.id;
  if (sid2) created.sessions.push(sid2);
  check('several teams on the same day (second workout)', r.status === 200 && !!sid2, show(r));

  r = await admin.get(`/api/sessions?date=${TODAY}`);
  const mine = r.json?.sessions?.filter(s => s.id === sid || s.id === sid2) ?? [];
  check('list a day shows both teams', r.status === 200 && mine.length === 2, show(r));
  check('team with a start time is listed before the one without', mine[0]?.id === sid, mine.map(s => s.team).join(' | '));
  check('plan round-trips exactly (exercise, reps, notes)', JSON.stringify(mine.find(s => s.id === sid)?.plan) === JSON.stringify(PLAN));
  r = await admin.get(`/api/sessions?from=${TODAY}&to=${addDays(TODAY, 6)}`);
  check('week range works', r.status === 200 && r.json?.sessions?.length >= 2, show(r));
  r = await admin.get(`/api/sessions?from=${TODAY}&to=${addDays(TODAY, 120)}`);
  check('range over 62 days rejected', r.status === 400, show(r));
  r = await admin.get('/api/sessions');
  check('missing date params rejected', r.status === 400, show(r));
  r = await admin.get(`/api/sessions/${sid}`);
  check('get one workout', r.status === 200 && r.json?.session?.title === 'Lower body strength', show(r));
  r = await admin.put(`/api/sessions/${sid}`, { ...sessionBody, title: 'Lower body strength v2' });
  check('update a workout', r.status === 200 && r.json?.session?.title === 'Lower body strength v2', show(r));
  r = await admin.get('/api/sessions/00000000-0000-4000-8000-000000000000');
  check('unknown workout -> 404', r.status === 404, show(r));
  r = await admin.get('/api/sessions/not-a-uuid');
  check('malformed workout id -> 404', r.status === 404, show(r));
  r = await admin.post('/api/sessions/copy', { from: TODAY, to: TODAY });
  check('copying a day onto itself rejected', r.status === 400, show(r));
  r = await admin.post('/api/sessions/copy', { from: addDays(TODAY, 40), to: addDays(TODAY, 41) });
  check('copying an empty day rejected', r.status === 400, show(r));
  const tomorrow = addDays(TODAY, 1);
  r = await admin.post('/api/sessions/copy', { from: TODAY, to: tomorrow });
  const copies = r.json?.sessions ?? [];
  copies.forEach(s => created.sessions.push(s.id));
  check('copy a day onto another', r.status === 200 && copies.length >= 2, show(r));

  section('5b. Groups and coaches on a workout');
  const U1 = '11111111-1111-4111-8111-111111111111';
  const U2 = '22222222-2222-4222-8222-222222222222';
  const groupsBody = {
    ...sessionBody,
    team: `Group Team ${stamp}`,
    title: 'Circuit',
    groups: [
      { id: 'ga', name: 'Group A', coachIds: [U1, U2, U1] },
      { id: 'gb', name: 'Group B', coachIds: [U2] },
    ],
  };
  r = await admin.post('/api/sessions', { ...groupsBody, groups: [{ id: 'x', name: '  ', coachIds: [] }] });
  check('a group needs a name', r.status === 400, show(r));
  r = await admin.post('/api/sessions', { ...groupsBody, groups: [{ id: 'a', name: 'Same', coachIds: [] }, { id: 'b', name: 'same', coachIds: [] }] });
  check('two groups cannot share a name', r.status === 400, show(r));
  r = await admin.post('/api/sessions', { ...groupsBody, groups: [{ id: 'a', name: 'A', coachIds: ['not-a-uuid'] }] });
  check('a coach must be a real person id', r.status === 400, show(r));
  r = await admin.post('/api/sessions', { ...groupsBody, groups: Array.from({ length: 13 }, (_, i) => ({ id: `g${i}`, name: `G${i}`, coachIds: [] })) });
  check('more than 12 groups rejected', r.status === 400, show(r));
  r = await admin.post('/api/sessions', { ...groupsBody, groups: [{ id: 'a', name: 'A', coachIds: [], extra: 1 }] });
  check('unknown group fields rejected', r.status === 400, show(r));
  r = await admin.post('/api/sessions', { ...groupsBody, groups: 'everyone' });
  check('groups must be a list', r.status === 400, show(r));

  r = await admin.post('/api/sessions', groupsBody);
  const gsid0 = r.json?.session?.id;
  if (gsid0) created.sessions.push(gsid0);
  check('create a workout with two groups; a coach listed twice is kept once', r.status === 200 && r.json?.session?.groups?.length === 2 && r.json.session.groups[0].coachIds.length === 2, show(r));
  r = await admin.get(`/api/sessions/${gsid0}`);
  check('groups, and several coaches per group, round-trip', JSON.stringify(r.json?.session?.groups) === JSON.stringify([{ id: 'ga', name: 'Group A', coachIds: [U1, U2] }, { id: 'gb', name: 'Group B', coachIds: [U2] }]), show(r));
  const gRow = (await db.from('ath_team_sessions').select('*').eq('id', gsid0).single()).data;
  check('groups and their coaches are ciphertext at rest', gRow?.groups_enc?.startsWith('v1.') && !JSON.stringify(gRow).includes('Group A') && !JSON.stringify(gRow).includes(U1));
  check('a workout without groups stores nothing for them', (await db.from('ath_team_sessions').select('groups_enc').eq('id', sid).single()).data?.groups_enc === null);
  r = await admin.get(`/api/sessions/${sid}`);
  check('and reads back as no groups', Array.isArray(r.json?.session?.groups) && r.json.session.groups.length === 0, show(r));
  r = await admin.put(`/api/sessions/${gsid0}`, { ...groupsBody, groups: [] });
  check('groups can be cleared', r.status === 200 && r.json?.session?.groups?.length === 0, show(r));
  r = await admin.put(`/api/sessions/${gsid0}`, groupsBody);
  check('and put back', r.status === 200 && r.json?.session?.groups?.length === 2, show(r));

  // Editing a workout without mentioning groups keeps who is in charge: they are changed with "Coaches on Site".
  const groupsBodyNoGroups = { ...groupsBody };
  delete groupsBodyNoGroups.groups;
  r = await admin.put(`/api/sessions/${gsid0}`, { ...groupsBodyNoGroups, title: 'Circuit v2' });
  check(
    'editing a workout without sending groups keeps its groups and coaches',
    r.status === 200 && r.json?.session?.title === 'Circuit v2' && JSON.stringify(r.json.session.groups.map(g => [g.name, g.coachIds])) === JSON.stringify([['Group A', [U1, U2]], ['Group B', [U2]]]),
    show(r),
  );
  const beforeCoaches = await admin.get(`/api/sessions/${gsid0}`);
  check('...and they are still there when read back', beforeCoaches.json?.session?.groups?.length === 2 && beforeCoaches.json.session.title === 'Circuit v2', show(beforeCoaches));

  // Coaches on Site: PUT /api/sessions/:id/groups replaces just the groups.
  const gUrl = `/api/sessions/${gsid0}/groups`;
  r = await anon.put(gUrl, { groups: [] });
  check('Coaches on Site needs a sign-in (401)', r.status === 401, show(r));
  r = await admin.put('/api/sessions/00000000-0000-4000-8000-000000000000/groups', { groups: [] });
  check('...an unknown workout is 404', r.status === 404, show(r));
  r = await admin.put('/api/sessions/not-an-id/groups', { groups: [] });
  check('...and so is a made-up id', r.status === 404, show(r));
  for (const [label, body] of [
    ['a group without a name', { groups: [{ id: 'x', name: '  ', coachIds: [] }] }],
    ['two groups with the same name', { groups: [{ id: 'a', name: 'Same', coachIds: [] }, { id: 'b', name: 'same', coachIds: [] }] }],
    ['a coach that is not a real person id', { groups: [{ id: 'a', name: 'A', coachIds: ['nope'] }] }],
    ['more than 12 groups', { groups: Array.from({ length: 13 }, (_, i) => ({ id: `g${i}`, name: `G${i}`, coachIds: [] })) }],
    ['no list of groups at all', {}],
    ['something else smuggled in with the groups', { groups: [], title: 'sneaky' }],
  ]) {
    r = await admin.put(gUrl, body);
    check(`Coaches on Site refuses ${label} (400)`, r.status === 400, show(r));
  }
  r = await admin.get(`/api/sessions/${gsid0}`);
  check('...and none of those refused saves changed anything', r.json?.session?.groups?.length === 2, show(r));
  r = await admin.put(gUrl, { groups: [{ id: 'solo', name: 'Squat rack', coachIds: [U1, U1] }] });
  check(
    'Coaches on Site replaces the groups and nothing else (same title, team and blocks); a coach listed twice is kept once',
    r.status === 200 &&
      JSON.stringify(r.json?.session?.groups) === JSON.stringify([{ id: 'solo', name: 'Squat rack', coachIds: [U1] }]) &&
      r.json.session.title === 'Circuit v2' &&
      r.json.session.team === groupsBody.team &&
      JSON.stringify(r.json.session.plan) === JSON.stringify(beforeCoaches.json.session.plan),
    show(r),
  );
  const gRow2 = (await db.from('ath_team_sessions').select('groups_enc').eq('id', gsid0).single()).data;
  check('...and the new groups are ciphertext at rest too', gRow2?.groups_enc?.startsWith('v1.') && !JSON.stringify(gRow2).includes('Squat rack') && !JSON.stringify(gRow2).includes(U1));
  const groupAudit = (await db.from('ath_audit_log').select('action, entity_id, details_enc').eq('action', 'session.groups').eq('entity_id', gsid0)).data ?? [];
  check('...and it is in the audit log, with the details encrypted', groupAudit.length >= 1 && groupAudit.every(a => a.details_enc?.startsWith('v1.')), JSON.stringify(groupAudit));
  r = await admin.put(gUrl, { groups: [] });
  check('an empty list takes every group off', r.status === 200 && r.json?.session?.groups?.length === 0 && (await db.from('ath_team_sessions').select('groups_enc').eq('id', gsid0).single()).data?.groups_enc === null, show(r));
  r = await admin.put(`/api/sessions/${gsid0}`, groupsBody); // the original title and groups, for the checks below
  check('...and the workout can be put back as it was', r.status === 200 && r.json?.session?.groups?.length === 2 && r.json.session.title === 'Circuit', show(r));
  const farDay = addDays(TODAY, 20);
  r = await admin.post('/api/sessions/copy', { from: TODAY, to: farDay });
  const farCopies = r.json?.sessions ?? [];
  farCopies.forEach(s => created.sessions.push(s.id));
  const copiedGroups = farCopies.find(s => s.team === groupsBody.team);
  check('copying a day keeps each workout\'s groups and coaches', r.status === 200 && JSON.stringify(copiedGroups?.groups?.map(g => [g.name, g.coachIds])) === JSON.stringify([['Group A', [U1, U2]], ['Group B', [U2]]]), show(r));

  section('5b2. Coach presets (the left side of Coaches on Site)');
  {
    const NO_SUCH = '00000000-0000-4000-8000-000000000000';
    const tableThere = !(await db.from('ath_group_presets').select('id').limit(1)).error;
    if (!tableThere) console.log('  - ath_group_presets is not on this database yet (run supabase/schema.sql): checking the "not ready" answers instead of saving');
    const g1 = { id: 'a', name: 'Group A', coachIds: [U1, U2] };
    const g2 = { id: 'b', name: 'Group B', coachIds: [U2] };
    const presetName = `E2E coaches ${stamp}`;

    r = await anon.get('/api/group-presets');
    check('without a sign-in the coach presets are closed (401)', r.status === 401, show(r));
    r = await anon.post('/api/group-presets', { name: 'x', groups: [g1] });
    check('...and so is saving one (401)', r.status === 401, show(r));
    r = await anon.patch(`/api/group-presets/${NO_SUCH}`, { name: 'x' });
    check('...and changing one (401)', r.status === 401, show(r));
    r = await anon.del(`/api/group-presets/${NO_SUCH}`);
    check('...and deleting one (401)', r.status === 401, show(r));

    // Bad requests are refused before the database is even asked, so these hold with or without the table.
    for (const [label, body] of [
      ['a blank name', { name: '   ', groups: [g1] }],
      ['a name that is too long', { name: 'x'.repeat(61), groups: [g1] }],
      ['no groups', { name: 'Empty', groups: [] }],
      ['a group without a name', { name: 'N', groups: [{ id: 'x', name: ' ', coachIds: [] }] }],
      ['two groups with the same name', { name: 'N', groups: [g1, { ...g2, name: 'group a' }] }],
      ['a coach that is not a real person id', { name: 'N', groups: [{ id: 'x', name: 'X', coachIds: ['nope'] }] }],
      ['more than 12 groups', { name: 'N', groups: Array.from({ length: 13 }, (_, i) => ({ id: `g${i}`, name: `G${i}`, coachIds: [] })) }],
      ['an extra field', { name: 'N', groups: [g1], folder: 'x' }],
    ]) {
      r = await admin.post('/api/group-presets', body);
      check(`a coach preset with ${label} is refused (400)`, r.status === 400, show(r));
    }
    r = await admin.patch(`/api/group-presets/${NO_SUCH}`, {});
    check('changing nothing is refused (400)', r.status === 400, show(r));
    r = await admin.patch('/api/group-presets/not-an-id', { name: 'x' });
    check('a made-up id is 404', r.status === 404, show(r));
    r = await admin.del('/api/group-presets/not-an-id');
    check('...for deleting too', r.status === 404, show(r));

    if (!tableThere) {
      r = await admin.get('/api/group-presets');
      check('without the table, listing says "not ready" (503 GROUP_PRESETS_NOT_READY), never a crash', r.status === 503 && r.json?.code === 'GROUP_PRESETS_NOT_READY', show(r));
      r = await admin.post('/api/group-presets', { name: presetName, groups: [g1] });
      check('...so does saving one', r.status === 503 && r.json?.code === 'GROUP_PRESETS_NOT_READY', show(r));
      r = await admin.patch(`/api/group-presets/${NO_SUCH}`, { name: 'x' });
      check('...and changing one', r.status === 503 && r.json?.code === 'GROUP_PRESETS_NOT_READY', show(r));
      r = await admin.del(`/api/group-presets/${NO_SUCH}`);
      check('...and deleting one', r.status === 503 && r.json?.code === 'GROUP_PRESETS_NOT_READY', show(r));
      r = await admin.put(gUrl, { groups: [g1] });
      check('...while choosing the coaches for a workout still works without any preset', r.status === 200 && r.json?.session?.groups?.length === 1, show(r));
      r = await admin.put(`/api/sessions/${gsid0}`, groupsBody);
    } else {
      r = await admin.get('/api/group-presets');
      check('the list of coach presets is open to signed-in people', r.status === 200 && Array.isArray(r.json?.presets), show(r));
      r = await admin.post('/api/group-presets', { name: `  ${presetName}  `, groups: [{ ...g1, coachIds: [U1, U2, U1] }, g2] });
      const pid = r.json?.preset?.id;
      check('saving the groups and coaches as a named preset works; a coach listed twice is kept once', r.status === 200 && !!pid && r.json.preset.name === presetName && JSON.stringify(r.json.preset.groups[0].coachIds) === JSON.stringify([U1, U2]), show(r));
      const pRow = (await db.from('ath_group_presets').select('*').eq('id', pid).single()).data;
      check('the preset name, groups and coaches are ciphertext at rest', pRow?.name_enc?.startsWith('v1.') && pRow?.groups_enc?.startsWith('v1.') && !JSON.stringify(pRow).includes('E2E coaches') && !JSON.stringify(pRow).includes('Group A') && !JSON.stringify(pRow).includes(U1));
      r = await admin.get('/api/group-presets');
      const listed = (r.json?.presets ?? []).find(p => p.id === pid);
      check('it shows up in the list with its groups', r.status === 200 && !!listed && listed.groups.length === 2 && listed.groups[1].name === 'Group B', show(r));
      r = await admin.post('/api/group-presets', { name: presetName.toUpperCase().replace('E2E', 'e2e  '), groups: [g1] });
      check('a second preset with the same name (any capitals, extra spaces) is refused (409 GROUP_PRESET_EXISTS)', r.status === 409 && r.json?.code === 'GROUP_PRESET_EXISTS', show(r));

      const otherName = `E2E other ${stamp}`;
      r = await admin.post('/api/group-presets', { name: otherName, groups: [g2] });
      const pid2 = r.json?.preset?.id;
      check('a second preset with another name is fine', r.status === 200 && !!pid2, show(r));
      r = await admin.patch(`/api/group-presets/${pid}`, { groups: [g2] });
      check('"Replace preset" swaps the groups and keeps the name', r.status === 200 && r.json?.preset?.name === presetName && r.json.preset.groups.length === 1 && r.json.preset.groups[0].name === 'Group B', show(r));
      r = await admin.patch(`/api/group-presets/${pid}`, { name: otherName.toLowerCase() });
      check('renaming to a name another preset has is refused (409)', r.status === 409 && r.json?.code === 'GROUP_PRESET_EXISTS', show(r));
      r = await admin.patch(`/api/group-presets/${pid}`, { name: presetName.toLowerCase() });
      check('...but its own name in other capitals is fine', r.status === 200 && r.json?.preset?.name === presetName.toLowerCase(), show(r));

      // Saving a preset never changes a workout, and applying one is just choosing the groups: nothing links them.
      r = await admin.get(`/api/sessions/${gsid0}`);
      check('saving presets did not change any workout', r.json?.session?.groups?.length === 2, show(r));

      r = await admin.del(`/api/group-presets/${pid}`);
      check('a preset can be deleted', r.status === 200, show(r));
      r = await admin.del(`/api/group-presets/${pid}`);
      check('...and deleting it again says it is gone (404)', r.status === 404 && r.json?.code === 'GROUP_PRESET_NOT_FOUND', show(r));
      r = await admin.patch(`/api/group-presets/${pid}`, { name: 'back from the dead' });
      check('...as does changing it (404)', r.status === 404 && r.json?.code === 'GROUP_PRESET_NOT_FOUND', show(r));
      r = await admin.del(`/api/group-presets/${pid2}`);
      check('the other test preset is cleaned up', r.status === 200, show(r));
    }
  }

  section('5c. Workout presets and folders');
  {
    const NO_SUCH = '00000000-0000-4000-8000-000000000000';
    r = await anon.get('/api/presets');
    check('without a sign-in the presets are closed (401)', r.status === 401, show(r));
    r = await anon.post('/api/presets', { fromSessionId: gsid0, name: 'x', folderId: null });
    check('...and so is saving one (401)', r.status === 401, show(r));
    r = await anon.post(`/api/presets/${NO_SUCH}/apply`, { dates: [TODAY] });
    check('...and applying one (401)', r.status === 401, show(r));
    r = await admin.get('/api/presets');
    check('the list has folders and presets', r.status === 200 && Array.isArray(r.json?.folders) && Array.isArray(r.json?.presets), show(r));
    r = await admin.post('/api/presets', { fromSessionId: gsid0, name: 'x', folderId: null }, { origin: false });
    check('a save without the site\'s own Origin is refused (CSRF)', r.status === 403, show(r));

    // Folders
    r = await admin.post('/api/preset-folders', { name: '   ' });
    check('a folder needs a name', r.status === 400, show(r));
    r = await admin.post('/api/preset-folders', { name: 'x'.repeat(41) });
    check('a folder name has a length limit', r.status === 400, show(r));
    r = await admin.post('/api/preset-folders', { name: 'ok', extra: 1 });
    check('unknown folder fields are rejected', r.status === 400, show(r));
    r = await admin.post('/api/preset-folders', { name: `  Folder   A ${stamp} ` });
    const fA = r.json?.folder?.id;
    check('create a folder (extra spaces tidied)', r.status === 200 && r.json?.folder?.name === `Folder A ${stamp}`, show(r));
    r = await admin.post('/api/preset-folders', { name: `folder a ${stamp}` });
    check('two folders cannot share a name, whatever the capital letters', r.status === 409 && r.json?.code === 'FOLDER_EXISTS', show(r));
    r = await admin.post('/api/preset-folders', { name: `Folder B ${stamp}` });
    const fB = r.json?.folder?.id;
    check('create a second folder', r.status === 200 && !!fB, show(r));
    const fRow = (await db.from('ath_preset_folders').select('*').eq('id', fA).single()).data;
    check('folder names are ciphertext at rest', fRow?.name_enc?.startsWith('v1.') && !JSON.stringify(fRow).includes('Folder A'));
    r = await admin.patch(`/api/preset-folders/${fB}`, { name: `Folder A ${stamp}` });
    check('renaming onto another folder\'s name is refused', r.status === 409, show(r));
    r = await admin.patch(`/api/preset-folders/${fB}`, { name: `Folder B2 ${stamp}` });
    check('rename a folder', r.status === 200 && r.json?.folder?.name === `Folder B2 ${stamp}`, show(r));
    r = await admin.patch('/api/preset-folders/not-an-id', { name: 'x' });
    check('a malformed folder id is "not found" (404)', r.status === 404, show(r));
    r = await admin.patch(`/api/preset-folders/${NO_SUCH}`, { name: 'x' });
    check('a folder that does not exist is "not found" (404)', r.status === 404, show(r));

    // Saving a workout as a preset
    const source = (await admin.get(`/api/sessions/${gsid0}`)).json?.session;
    r = await admin.post('/api/presets', { name: 'x', folderId: null });
    check('a preset must say which workout it comes from', r.status === 400, show(r));
    r = await admin.post('/api/presets', { fromSessionId: NO_SUCH, name: 'x', folderId: null });
    check('a workout that does not exist cannot be saved (404)', r.status === 404, show(r));
    r = await admin.post('/api/presets', { fromSessionId: gsid0, name: '   ', folderId: null });
    check('a preset needs a name', r.status === 400, show(r));
    r = await admin.post('/api/presets', { fromSessionId: gsid0, name: 'x', plan: [] });
    check('a plan sent in the request is refused (the server reads the workout itself)', r.status === 400, show(r));
    r = await admin.post('/api/presets', { fromSessionId: gsid0, name: 'x', folderId: NO_SUCH });
    check('a folder that does not exist is refused (404 FOLDER_NOT_FOUND)', r.status === 404 && r.json?.code === 'FOLDER_NOT_FOUND', show(r));
    r = await admin.post('/api/presets', { fromSessionId: gsid0, name: `  Circuit   ${stamp} `, folderId: fA });
    const pid = r.json?.preset?.id;
    const preset = r.json?.preset;
    check('save a workout as a preset in a folder', r.status === 200 && preset?.name === `Circuit ${stamp}` && preset.folderId === fA && preset.team === source.team && preset.title === 'Circuit', show(r));
    check('a preset has no date', !!preset && !('date' in preset));
    check('it keeps the blocks and exercises exactly', JSON.stringify(preset?.plan) === JSON.stringify(source.plan));
    check('it keeps the group names but leaves out the coaches (they change from day to day)', JSON.stringify(preset?.groups?.map(g => [g.name, g.coachIds])) === JSON.stringify([['Group A', []], ['Group B', []]]), show(r));
    const pRow = (await db.from('ath_presets').select('*').eq('id', pid).single()).data;
    check(
      'everything in a preset is ciphertext at rest',
      ['name_enc', 'team_enc', 'title_enc', 'plan_enc', 'groups_enc'].every(c => pRow?.[c]?.startsWith('v1.')) && !JSON.stringify(pRow).includes('Back Squat') && !JSON.stringify(pRow).includes('Group A') && !JSON.stringify(pRow).includes(U1),
    );

    // Renaming and moving
    r = await admin.patch(`/api/presets/${pid}`, {});
    check('a change must change something', r.status === 400, show(r));
    r = await admin.patch(`/api/presets/${pid}`, { name: '' });
    check('a preset cannot be renamed to nothing', r.status === 400, show(r));
    r = await admin.patch(`/api/presets/${pid}`, { extra: 1 });
    check('unknown preset fields are rejected', r.status === 400, show(r));
    r = await admin.patch(`/api/presets/${pid}`, { folderId: NO_SUCH });
    check('moving into a folder that does not exist is refused (404)', r.status === 404 && r.json?.code === 'FOLDER_NOT_FOUND', show(r));
    r = await admin.patch(`/api/presets/${NO_SUCH}`, { name: 'x' });
    check('a preset that does not exist is "not found" (404)', r.status === 404, show(r));
    r = await admin.patch('/api/presets/not-an-id', { name: 'x' });
    check('a malformed preset id is "not found" (404)', r.status === 404, show(r));
    r = await admin.patch(`/api/presets/${pid}`, { name: `Renamed ${stamp}`, folderId: fB });
    check('rename and move in one go', r.status === 200 && r.json?.preset?.name === `Renamed ${stamp}` && r.json.preset.folderId === fB, show(r));
    r = await admin.patch(`/api/presets/${pid}`, { folderId: null });
    check('take a preset out of its folder', r.status === 200 && r.json?.preset?.folderId === null && r.json.preset.name === `Renamed ${stamp}`, show(r));
    r = await admin.patch(`/api/presets/${pid}`, { folderId: fA });
    check('and put it back (the name is untouched by a move)', r.status === 200 && r.json?.preset?.folderId === fA && r.json.preset.name === `Renamed ${stamp}`, show(r));
    r = await admin.get('/api/presets');
    check('the list shows the preset in its folder', r.json?.presets?.find(p => p.id === pid)?.folderId === fA && r.json.folders.some(f => f.id === fA), show(r));

    // Putting presets in order (drag and drop, or the Move up / Move down buttons)
    r = await anon.post('/api/presets/reorder', { folderId: null, ids: [pid] });
    check('without a sign-in, putting presets in order is closed (401)', r.status === 401, show(r));
    r = await admin.post('/api/presets/reorder', { folderId: null, ids: [pid] }, { origin: false });
    check("...and without the site's own Origin it is refused (CSRF)", r.status === 403, show(r));
    for (const [what, body] of [
      ['an empty list', { folderId: fA, ids: [] }],
      ['no folder field', { ids: [pid] }],
      ['an id that is not an id', { folderId: fA, ids: ['nope'] }],
      ['the same preset twice', { folderId: fA, ids: [pid, pid] }],
      ['unknown fields', { folderId: fA, ids: [pid], extra: 1 }],
    ]) {
      r = await admin.post('/api/presets/reorder', body);
      check(`ordering is refused for ${what} (400)`, r.status === 400, show(r));
    }
    r = await admin.post('/api/presets/reorder', { folderId: fA, ids: [pid, NO_SUCH] });
    check('a preset that was just deleted is "not found" (404 PRESET_NOT_FOUND), and nothing is changed', r.status === 404 && r.json?.code === 'PRESET_NOT_FOUND', show(r));

    // Two more presets in the same folder, so there is something to put in order.
    r = await admin.post('/api/presets', { fromSessionId: gsid0, name: `Order B ${stamp}`, folderId: fA });
    const pidB = r.json?.preset?.id;
    r = await admin.post('/api/presets', { fromSessionId: gsid0, name: `Order C ${stamp}`, folderId: fA });
    const pidC = r.json?.preset?.id;
    check('two more presets saved in the same folder', !!pidB && !!pidC, show(r));
    let pidD = null;
    const place = async () => {
      const list = (await admin.get('/api/presets')).json?.presets ?? [];
      return { rows: list.filter(p => [pid, pidB, pidC, pidD].includes(p.id)), by: id => list.find(p => p.id === id) };
    };

    r = await admin.post('/api/presets/reorder', { folderId: fA, ids: [pidC, pid, pidB] });
    if (r.status === 503 && r.json?.code === 'ORDER_NOT_READY') {
      check('until the database has the sort_order column, ordering says so plainly (503 ORDER_NOT_READY) and nothing else breaks', /database update/i.test(r.json?.error ?? ''), show(r));
      console.log('  - skipped: the rest of the ordering checks need the sort_order column (run the "Round 6b" line from supabase/schema.sql on this database)');
      r = await admin.post('/api/presets/reorder', { folderId: fB, ids: [pidB] });
      check('...but moving a preset into another folder still works, and the answer says the order was not kept', r.status === 200 && r.json?.ordered === false && (await place()).by(pidB)?.folderId === fB, show(r));
    } else {
      check('put three presets in order inside a folder', r.status === 200 && r.json?.ok === true && r.json?.ordered === true, show(r));
      let pl = await place();
      check('...and the list now reports that order', pl.by(pidC)?.position === 0 && pl.by(pid)?.position === 1 && pl.by(pidB)?.position === 2, JSON.stringify(pl.rows.map(p => [p.name, p.position])));
      r = await admin.post('/api/presets', { fromSessionId: gsid0, name: `Order D ${stamp}`, folderId: fA });
      pidD = r.json?.preset?.id ?? null;
      check('a preset saved later goes to the end of the folder', r.status === 200 && r.json?.preset?.position === 3, show(r));
      r = await admin.post('/api/presets/reorder', { folderId: fB, ids: [pidD, pidB] });
      check('dropping presets into another folder moves them there, in that order', r.status === 200, show(r));
      pl = await place();
      check('...they are now in the other folder, first and second', pl.by(pidD)?.folderId === fB && pl.by(pidD)?.position === 0 && pl.by(pidB)?.folderId === fB && pl.by(pidB)?.position === 1, JSON.stringify([pl.by(pidD), pl.by(pidB)].map(p => [p?.folderId, p?.position])));
      check('...and the rest stay where they were', pl.by(pidC)?.folderId === fA && pl.by(pid)?.folderId === fA && pl.by(pidC)?.position === 0 && pl.by(pid)?.position === 1);
      r = await admin.patch(`/api/presets/${pidD}`, { folderId: fA });
      check('moving one with Edit puts it at the end of the other folder', r.status === 200 && r.json?.preset?.folderId === fA && r.json.preset.position === 2, show(r));
      r = await admin.patch(`/api/presets/${pidD}`, { name: `Order D2 ${stamp}` });
      check('renaming it keeps its place', r.status === 200 && r.json?.preset?.position === 2, show(r));
      r = await admin.post('/api/presets/reorder', { folderId: NO_SUCH, ids: [pidD] });
      check('ordering into a folder that does not exist is refused (404 FOLDER_NOT_FOUND)', r.status === 404 && r.json?.code === 'FOLDER_NOT_FOUND', show(r));
      r = await admin.post('/api/presets/reorder', { folderId: null, ids: [pidD, pidC] });
      pl = await place();
      check('the "no folder" list can be put in order too', r.status === 200 && pl.by(pidD)?.folderId === null && pl.by(pidD)?.position === 0 && pl.by(pidC)?.position === 1, show(r));
    }
    for (const extra of [pidB, pidC, pidD]) if (extra) await admin.del(`/api/presets/${extra}`); // back to the one preset the checks below expect

    // Applying it to days
    const A1 = addDays(TODAY, 40);
    const A2 = addDays(TODAY, 41);
    const A3 = addDays(TODAY, 42);
    const A4 = addDays(TODAY, 43);
    const A5 = addDays(TODAY, 44);
    const apply = (id, body) => admin.post(`/api/presets/${id}/apply`, body);
    const keep = res => (res.json?.sessions ?? []).forEach(s => created.sessions.push(s.id));
    r = await apply(pid, { dates: [] });
    check('apply needs at least one day', r.status === 400, show(r));
    r = await apply(pid, { dates: ['2026-02-30'] });
    check('apply needs real dates', r.status === 400, show(r));
    r = await apply(pid, { dates: Array.from({ length: 32 }, (_, i) => addDays(TODAY, 100 + i)) });
    check('apply is limited to 31 days at a time', r.status === 400, show(r));
    r = await apply(pid, { dates: [A1], extra: 1 });
    check('unknown apply fields are rejected', r.status === 400, show(r));
    r = await apply(pid, { dates: [A1], startTime: '25:00' });
    check('apply needs a real start time', r.status === 400, show(r));
    r = await apply(pid, { dates: [A1], team: '  ' });
    check('apply cannot blank the team', r.status === 400, show(r));
    r = await apply(NO_SUCH, { dates: [A1] });
    check('applying a preset that does not exist is 404', r.status === 404, show(r));

    r = await apply(pid, { dates: [A2, A1, A1] });
    keep(r);
    const made = r.json?.sessions ?? [];
    check('apply to two days (given out of order, one twice) adds one workout per day, in date order', r.status === 200 && made.map(s => s.date).join() === [A1, A2].join() && r.json.skipped.length === 0, show(r));
    check(
      'each new workout is the preset: same team, title, time and blocks',
      made.length === 2 && made.every(s => s.team === source.team && s.title === 'Circuit' && s.startTime === source.startTime && JSON.stringify(s.plan) === JSON.stringify(source.plan)),
    );
    check('...with the groups but nobody in charge yet', made.length === 2 && made.every(s => JSON.stringify(s.groups.map(g => [g.name, g.coachIds])) === JSON.stringify([['Group A', []], ['Group B', []]])));
    r = await admin.get(`/api/sessions?date=${A1}`);
    check('the new workout really is on the schedule for that day', (r.json?.sessions ?? []).some(s => s.id === made[0]?.id), show(r));

    r = await apply(pid, { dates: [A1, A2] });
    keep(r);
    check('applying again adds nothing and says which days it skipped (no double-booking)', r.status === 200 && r.json?.sessions?.length === 0 && r.json.skipped.join() === [A1, A2].join(), show(r));
    r = await apply(pid, { dates: [A1, A3] });
    keep(r);
    check('a mix adds the new day and skips the one it already has', r.status === 200 && r.json?.sessions?.map(s => s.date).join() === A3 && r.json.skipped.join() === A1, show(r));
    r = await apply(pid, { dates: [A4], team: `Other Team ${stamp}`, startTime: '07:30' });
    keep(r);
    check('apply can use a different team and start time', r.status === 200 && r.json?.sessions?.[0]?.team === `Other Team ${stamp}` && r.json.sessions[0].startTime === '07:30' && r.json.sessions[0].title === 'Circuit', show(r));
    r = await apply(pid, { dates: [A5], startTime: null });
    keep(r);
    check('apply can remove the start time', r.status === 200 && r.json?.sessions?.[0]?.startTime === null, show(r));
    r = await apply(pid, { dates: [TODAY], team: `Today Team ${stamp}` });
    keep(r);
    check('a preset can be applied to today', r.status === 200 && r.json?.sessions?.length === 1 && r.json.sessions[0].date === TODAY, show(r));

    // Deleting
    r = await admin.del(`/api/presets/${pid}`);
    check('delete a preset', r.status === 200, show(r));
    r = await admin.get(`/api/sessions?date=${A1}`);
    check('workouts already scheduled from it stay', (r.json?.sessions ?? []).some(s => s.id === made[0]?.id), show(r));
    r = await admin.del(`/api/presets/${pid}`);
    check('deleting it twice is "not found" (404)', r.status === 404, show(r));

    r = await admin.post('/api/presets', { fromSessionId: gsid0, name: `Keep ${stamp}`, folderId: fB });
    const keptId = r.json?.preset?.id;
    r = await admin.del(`/api/preset-folders/${fB}`);
    check('deleting a folder keeps its presets', r.status === 200 && r.json?.presetsKept === 1, show(r));
    r = await admin.get('/api/presets');
    check('...they just have no folder any more', r.json?.presets?.find(p => p.id === keptId)?.folderId === null && !r.json.folders.some(f => f.id === fB), show(r));
    r = await admin.del(`/api/preset-folders/${fB}`);
    check('deleting a folder twice is "not found" (404)', r.status === 404, show(r));
  }

  section('6. Quotes and messages');
  r = await admin.post('/api/messages', { kind: 'quote', text: '', author: '' });
  check('empty message rejected', r.status === 400, show(r));
  r = await admin.post('/api/messages', { kind: 'quote', text: 'Earn it every rep.', author: 'Coach <b>x</b>' });
  const mid = r.json?.message?.id;
  if (mid) created.messages.push(mid);
  check('add a quote', r.status === 200 && !!mid, show(r));
  r = await admin.patch(`/api/messages/${mid}`, { active: false });
  check('hide a quote', r.status === 200 && r.json?.message?.active === false, show(r));
  r = await admin.get('/api/messages');
  check('list quotes (author kept as plain text)', r.status === 200 && r.json?.messages?.some(m => m.id === mid && m.author === 'Coach <b>x</b>'), show(r));

  section('7. TVs: pairing, device control, concurrency');
  r = await admin.post('/api/tvs', { name: `E2E TV ${stamp}` });
  const tvId = r.json?.tv?.id;
  const pin = r.json?.pin;
  if (tvId) created.tvs.push(tvId);
  check('create a TV and get an 8-digit PIN', r.status === 200 && /^\d{8}$/.test(pin ?? ''), show(r));
  const tvRow = (await db.from('ath_tvs').select('*').eq('id', tvId).single()).data;
  check('PIN is stored only as a hash', !!tvRow && tvRow.pair_pin_hash?.length === 64 && !JSON.stringify(tvRow).includes(pin), JSON.stringify(tvRow));
  check('TV name is encrypted at rest', tvRow?.name_enc?.startsWith('v1.') && !tvRow.name_enc.includes('E2E'));

  const tv = new Client();
  r = await tv.post('/api/tv/pair', { pin: '00000000' });
  check('wrong PIN rejected', r.status === 401, show(r));
  r = await tv.post('/api/tv/pair', { pin: 'abcd' });
  check('malformed PIN rejected', r.status === 401, show(r));
  r = await tv.post('/api/tv/pair', { pin });
  check('correct PIN pairs the TV and sets a device cookie', r.status === 200 && r.setCookie.some(c => /^ath_tv=/.test(c) && /httponly/i.test(c)), show(r));
  r = await new Client().post('/api/tv/pair', { pin });
  check('a PIN works only once', r.status === 401, show(r));

  r = await tv.get('/api/tv/state');
  check('paired TV reads its state (idle)', r.status === 200 && r.json?.state?.status === 'idle' && r.json?.tv?.name === `E2E TV ${stamp}`, show(r));
  r = await tv.get('/api/tv/info');
  check("TV info lists today's workouts and quotes", r.status === 200 && r.json?.sessions?.some(s => s.id === sid) && Array.isArray(r.json?.messages), show(r));
  check('TV info carries exercise summaries', r.json?.sessions?.find(s => s.id === sid)?.exercises?.[0]?.exercise === 'Back Squat');
  check('TV info never carries which coach is in which group', r.json?.sessions?.every(s => Array.isArray(s.groups) && s.groups.length === 0), show(r));
  r = await tv.get('/api/users');
  check('a TV device cannot reach people/admin routes', r.status === 401, show(r));
  r = await tv.post('/api/sessions', sessionBody);
  check('a TV device cannot create workouts', r.status === 401, show(r));
  const forged = new Client();
  const goodCookie = tv.cookies.get('ath_tv') ?? '';
  forged.cookies.set('ath_tv', goodCookie.slice(0, -2) + (goodCookie.endsWith('AA') ? 'BB' : 'AA'));
  r = await forged.get('/api/tv/state');
  check('a tampered device cookie is rejected', r.status === 401, show(r));

  r = await tv.post('/api/tv/command', { type: 'hack' });
  check('unknown command rejected', r.status === 400, show(r));
  r = await tv.post('/api/tv/command', { type: 'start', sessionId: '00000000-0000-4000-8000-000000000000' });
  check('starting a workout that does not exist -> 404', r.status === 404, show(r));
  r = await tv.post('/api/tv/command', { type: 'start', sessionId: sid, steps: [] });
  check('client-supplied steps are rejected (server builds them)', r.status === 400, show(r));
  r = await tv.post('/api/tv/command', { type: 'add', seconds: 99999 });
  check('absurd time adjustment rejected', r.status === 400, show(r));
  r = await tv.post('/api/tv/command', { type: 'pause' });
  check('pausing while idle changes nothing', r.status === 200 && r.json?.state?.status === 'idle', show(r));

  r = await tv.post('/api/tv/command', { type: 'start', sessionId: sid });
  check('start a workout from the TV (no sign-in needed)', r.status === 200 && r.json?.state?.status === 'running' && r.json.state.steps.length === 7 && r.json.state.team.startsWith('Varsity'), show(r));
  const first = r.json?.state;
  check('the TV state carries several exercises per block, each with its side', first?.steps?.[1]?.exercises?.[0]?.name === 'Back Squat' && first?.steps?.[1]?.exercises?.[0]?.reps === '5 x 5' && first?.steps?.[1]?.exercises?.[1]?.side === 'left' && first?.steps?.[1]?.exercises?.[2]?.side === 'right');
  check('server clock is returned for sync', Math.abs(r.json?.serverNow - Date.now()) < 5000);
  r = await tv.post('/api/tv/command', { type: 'pause' });
  check('pause', r.json?.state?.status === 'paused', show(r));
  r = await tv.post('/api/tv/command', { type: 'resume' });
  check('resume', r.json?.state?.status === 'running', show(r));
  r = await tv.post('/api/tv/command', { type: 'next' });
  check('next block', r.json?.state?.stepIndex === 1, show(r));
  r = await tv.post('/api/tv/command', { type: 'add', seconds: 30 });
  check('add 30 seconds', r.status === 200, show(r));
  r = await tv.post('/api/tv/command', { type: 'prev' });
  check('previous block', r.status === 200, show(r));
  r = await tv.post('/api/tv/command', { type: 'restart' });
  check('restart', r.json?.state?.stepIndex === 0, show(r));

  // A phone (signed-in coach) sees and controls the same timer.
  r = await admin.get(`/api/tvs/${tvId}/state`);
  check('a signed-in phone sees the same live state', r.status === 200 && r.json?.state?.status === 'running' && r.json?.tv?.paired === true, show(r));
  r = await admin.post(`/api/tvs/${tvId}/command`, { type: 'pause' });
  check('a signed-in phone can control the TV', r.json?.state?.status === 'paused', show(r));
  r = await tv.get('/api/tv/state');
  check("and the TV sees the phone's change", r.json?.state?.status === 'paused', show(r));
  r = await admin.post(`/api/tvs/${tvId}/command`, { type: 'resume' });

  // Per-TV customization
  r = await admin.get(`/api/tvs/${tvId}/settings`);
  check('TV settings load with defaults', r.status === 200 && r.json?.settings?.side === 'both' && r.json?.settings?.idle?.showQuotes === true, show(r));
  check(
    'new TVs show what is next 15 seconds before a block ends, keep "complete" up for 15 seconds, show the countdown, and hide no quotes',
    r.json?.settings?.nextPreview?.enabled === true && r.json?.settings?.nextPreview?.seconds === 15 && r.json?.settings?.complete?.seconds === 15 && r.json?.settings?.idle?.showCountdown === true && r.json?.settings?.idle?.hiddenQuoteIds?.length === 0,
    show(r),
  );
  const base = r.json?.settings;
  r = await admin.put(`/api/tvs/${tvId}/settings`, { ...base, side: 'left', textScale: 'xlarge', idle: { ...base.idle, showQuotes: false }, bogus: true });
  check('settings with an unknown option are rejected', r.status === 400, show(r));
  r = await admin.put(`/api/tvs/${tvId}/settings`, { ...base, accent: 'red' });
  check('an invalid colour is rejected', r.status === 400, show(r));
  r = await admin.put(`/api/tvs/${tvId}/settings`, { ...base, sound: { ...base.sound, volume: 500 } });
  check('an out-of-range volume is rejected', r.status === 400, show(r));
  r = await admin.put(`/api/tvs/${tvId}/settings`, { ...base, idle: { ...base.idle, quoteIds: [mid] } });
  check('the old "only these quotes" option is gone: it is rejected, never silently limits a TV', r.status === 400, show(r));
  for (const bad of [{ nextPreview: { enabled: true, seconds: 4 } }, { nextPreview: { enabled: true, seconds: 61 } }, { complete: { seconds: 4 } }, { complete: { seconds: 500 } }]) {
    r = await admin.put(`/api/tvs/${tvId}/settings`, { ...base, ...bad });
    check(`out-of-range ${JSON.stringify(bad)} is rejected`, r.status === 400, show(r));
  }
  r = await admin.put(`/api/tvs/${tvId}/settings`, {
    ...base,
    side: 'left',
    textScale: 'xlarge',
    nextPreview: { enabled: true, seconds: 20 },
    complete: { seconds: 30 },
    idle: { ...base.idle, hiddenQuoteIds: [mid] },
  });
  check('valid settings are saved', r.status === 200 && r.json?.settings?.side === 'left', show(r));
  r = await tv.get('/api/tv/state');
  check(
    'the TV receives its settings with its state (including its own preview time, completion time and hidden quotes)',
    r.status === 200 && r.json?.settings?.side === 'left' && r.json?.settings?.textScale === 'xlarge' && r.json?.settings?.idle?.hiddenQuoteIds?.[0] === mid && r.json?.settings?.nextPreview?.seconds === 20 && r.json?.settings?.complete?.seconds === 30,
    show(r),
  );
  r = await tv.put(`/api/tvs/${tvId}/settings`, base);
  check('a TV device cannot change settings', r.status === 401, show(r));
  const setRow = (await db.from('ath_tvs').select('settings_enc').eq('id', tvId).single()).data;
  check('settings are encrypted at rest', setRow?.settings_enc?.startsWith('v1.') && !setRow.settings_enc.includes('xlarge'));
  // Quick volume change from the phone remote
  r = await admin.patch(`/api/tvs/${tvId}/settings`, { volume: 35 });
  check('the phone can change just the volume', r.status === 200 && r.json?.settings?.sound?.volume === 35, show(r));
  check('...without touching any other option', r.json?.settings?.side === 'left' && r.json?.settings?.textScale === 'xlarge' && r.json?.settings?.idle?.hiddenQuoteIds?.[0] === mid && r.json?.settings?.nextPreview?.seconds === 20, show(r));
  r = await tv.get('/api/tv/state');
  check('the TV receives the new volume', r.json?.settings?.sound?.volume === 35, show(r));
  r = await admin.get(`/api/tvs/${tvId}/state`);
  check('the phone sees the TV settings with the state', r.status === 200 && r.json?.settings?.sound?.volume === 35, show(r));
  for (const bad of [101, -1, 12.5, '50', null]) {
    r = await admin.patch(`/api/tvs/${tvId}/settings`, { volume: bad });
    check(`volume ${JSON.stringify(bad)} is rejected`, r.status === 400, show(r));
  }
  r = await admin.patch(`/api/tvs/${tvId}/settings`, { volume: 50, side: 'right' });
  check('the volume endpoint rejects any other option', r.status === 400, show(r));
  r = await tv.patch(`/api/tvs/${tvId}/settings`, { volume: 10 });
  check('a TV device cannot change the volume', r.status === 401, show(r));
  r = await admin.patch('/api/tvs/00000000-0000-4000-8000-000000000000/settings', { volume: 10 });
  check('volume change on an unknown TV is 404', r.status === 404, show(r));
  r = await admin.patch(`/api/tvs/${tvId}/settings`, { volume: 100 });
  check('full volume (100) is accepted', r.status === 200 && r.json?.settings?.sound?.volume === 100, show(r));
  r = await tv.get('/api/tv/info');
  check('TV info quotes carry ids so a TV can hide the ones it does not want', r.json?.messages?.every(m => typeof m.id === 'string'), show(r));

  // A TV saved before this change was limited to "only these quotes": that list must now be ignored, so every quote shows.
  const legacySettings = { ...base, idle: { ...base.idle, quoteIds: [mid] } };
  delete legacySettings.idle.hiddenQuoteIds;
  delete legacySettings.nextPreview;
  delete legacySettings.complete;
  await db.from('ath_tvs').update({ settings_enc: encryptField(JSON.stringify(legacySettings), 'ath_tvs.settings', env.ENCRYPTION_KEY) }).eq('id', tvId);
  r = await tv.get('/api/tv/state');
  check(
    'a TV saved with the old "only these quotes" list now shows every quote (nothing hidden), and gets the new options filled in',
    r.status === 200 && r.json?.settings?.idle?.hiddenQuoteIds?.length === 0 && !('quoteIds' in (r.json?.settings?.idle ?? {})) && r.json?.settings?.nextPreview?.seconds === 15 && r.json?.settings?.complete?.seconds === 15,
    show(r),
  );

  // A quote added now is on the TV's very next refresh, with nothing to tick.
  r = await admin.post('/api/messages', { kind: 'quote', text: 'Brand new quote.', author: '' });
  const newMid = r.json?.message?.id;
  if (newMid) created.messages.push(newMid);
  r = await tv.get('/api/tv/info');
  check('a quote added just now is already in what the TV fetches next', !!r.json?.messages?.some(m => m.id === newMid), show(r));

  // Concurrency: many simultaneous commands must never be lost or half-applied.
  const before = (await tv.get('/api/tv/state')).json.state.version;
  const results = await Promise.all(Array.from({ length: 10 }, () => tv.post('/api/tv/command', { type: 'add', seconds: 1 })));
  const ok = results.filter(x => x.status === 200).length;
  const busy = results.filter(x => x.status === 409).length;
  const after = (await tv.get('/api/tv/state')).json.state.version;
  check('10 simultaneous commands: each is applied once or told to retry (no 500s)', ok + busy === 10 && ok >= 1, `ok=${ok} busy=${busy} other=${10 - ok - busy}`);
  check('no lost updates: version rose by exactly the number of successes', after - before === ok, `before=${before} after=${after} ok=${ok}`);

  const stRow = (await db.from('ath_tvs').select('state_enc').eq('id', tvId).single()).data;
  check('timer state (with exercise names) is encrypted at rest', stRow?.state_enc?.startsWith('v1.') && !stRow.state_enc.includes('Back Squat'));

  r = await tv.post('/api/tv/command', { type: 'stop' });
  check('stop clears the TV', r.json?.state?.status === 'idle', show(r));

  r = await admin.post(`/api/tvs/${tvId}/unpair`);
  check('disconnect a TV', r.status === 200, show(r));
  r = await tv.get('/api/tv/state');
  check('a disconnected TV falls back to the PIN screen (401 NOT_PAIRED)', r.status === 401 && r.json?.code === 'NOT_PAIRED', show(r));
  r = await admin.post(`/api/tvs/${tvId}/pin`);
  const pin2 = r.json?.pin;
  check('issue a fresh PIN', r.status === 200 && /^\d{8}$/.test(pin2 ?? ''), show(r));
  r = await new Client().post('/api/tv/pair', { pin: pin2 });
  check('the new PIN re-pairs a screen', r.status === 200, show(r));
  r = await admin.patch(`/api/tvs/${tvId}`, { name: `E2E TV renamed ${stamp}` });
  check('rename a TV', r.status === 200, show(r));
  const spam = new Client();
  let sp;
  for (let i = 0; i < 12; i++) sp = await spam.post('/api/tv/pair', { pin: String(10000000 + i) });
  check('PIN guessing is rate limited (429 after repeated misses)', sp.status === 429, show(sp));

  section('8. Stored data is encrypted at rest');
  const uRow = (await db.from('ath_users').select('*').eq('id', meId).single()).data;
  const plain = JSON.stringify(uRow);
  check('username, name and email are ciphertext', ['username_enc', 'full_name_enc', 'email_enc'].every(k => uRow[k].startsWith('v1.')) && !plain.includes(ADMIN.username) && !plain.includes('E2E Admin') && !plain.includes('example.invalid'));
  check('password is a bcrypt hash (cost 12), never the password', /^\$2[aby]\$12\$/.test(uRow.password_hash) && !plain.includes(NEWPASS));
  const sRow = (await db.from('ath_team_sessions').select('*').eq('id', sid).single()).data;
  const sPlain = JSON.stringify(sRow);
  check('workout team, title, notes and plan are ciphertext', ['team_enc', 'title_enc', 'notes_enc', 'plan_enc'].every(k => sRow[k].startsWith('v1.')) && !/Varsity|Lower body|Back Squat|wraps/.test(sPlain));
  const mRow = (await db.from('ath_messages').select('*').eq('id', mid).single()).data;
  check('quote text is ciphertext', mRow.text_enc.startsWith('v1.') && !JSON.stringify(mRow).includes('Earn it'));
  const audit = (await db.from('ath_audit_log').select('*').gte('created_at', startedAt).limit(5)).data ?? [];
  check('audit trail is being written and its details are encrypted', audit.length > 0 && audit.every(a => !a.details_enc || a.details_enc.startsWith('v1.')) && !JSON.stringify(audit).includes(ADMIN.username));
  const attempts = (await db.from('ath_login_attempts').select('*').gte('created_at', startedAt).limit(20)).data ?? [];
  check('rate-limit records hold only hashes (no usernames or IPs)', attempts.length > 0 && attempts.every(a => /^[0-9a-f]{64}$/.test(a.subject_hash)) && !JSON.stringify(attempts).includes('lockout'));

  section('9. Daily email route');
  r = await anon.get('/api/cron/digest', { origin: false, headers: { Authorization: `Bearer ${env.CRON_SECRET}` } });
  check('with the right secret the route runs; with email disabled it fails cleanly (500) and releases its claim', r.status === 500 || r.status === 200, show(r));
  const claim = (await db.from('ath_digest_log').select('digest_date').eq('digest_date', TODAY)).data ?? [];
  check('a failed send does not leave an "already sent" marker behind', r.status === 200 || claim.length === 0, JSON.stringify(claim));
  if (r.status === 200) await db.from('ath_digest_log').delete().eq('digest_date', TODAY); // a good run leaves the marker; clear it so the checks below can run the job themselves

  section('9b. Push notifications (OneSignal)');
  r = await anon.post('/api/push/test');
  check('without a sign-in the push test route is closed (401)', r.status === 401, show(r));
  r = await anon.get('/api/push/devices');
  check('without a sign-in the device check is closed (401)', r.status === 401, show(r));
  if (!pushServer) {
    r = await admin.post('/api/push/test');
    check('push not set up -> the test route says so (503 PUSH_NOT_CONFIGURED), nothing crashes', r.status === 503 && r.json?.code === 'PUSH_NOT_CONFIGURED', show(r));
    r = await admin.get('/api/push/devices');
    check('push not set up -> the device check says so too (503 PUSH_NOT_CONFIGURED)', r.status === 503 && r.json?.code === 'PUSH_NOT_CONFIGURED', show(r));
  } else {
    const sleep = ms => new Promise(res => setTimeout(res, ms));
    const waitHit = async (since, pred = () => true, ms = 6000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        const hit = pushHits.slice(since).find(pred);
        if (hit) return hit;
        await sleep(100);
      }
      return null;
    };
    const quiet = async since => {
      await sleep(1500); // notifications go out after the response, so give a wrong one time to show up
      return pushHits.length === since;
    };
    const ids = h => h?.body?.include_aliases?.external_id ?? [];
    const title = h => h?.body?.headings?.en ?? '';
    const pushTeam = `Push Team ${stamp}`;
    const pushBody = { ...sessionBody, team: pushTeam, title: 'Push drill' };
    const otherId = await insertUser({ username: `e2e.push.${stamp}`, name: 'E2E Push', email: `e2e.push.${stamp}@example.invalid`, password: 'Temp-Pass-1abc', mustChange: false });

    let since = pushHits.length;
    r = await admin.post('/api/push/test');
    let hit = await waitHit(since);
    check('"send me a test" works (200)', r.status === 200 && r.json?.ok === true, show(r));
    check('the test goes only to the signed-in person, to the right OneSignal app, with the REST key in the header', !!hit && ids(hit).length === 1 && ids(hit)[0] === meId && hit.body.app_id === PUSH_APP_ID && hit.auth === `Key ${PUSH_KEY}` && hit.body.target_channel === 'push', JSON.stringify(hit));
    check('the REST key never appears in the request body', !!hit && !JSON.stringify(hit.body).includes(PUSH_KEY));

    since = pushHits.length;
    r = await admin.get('/api/push/devices');
    hit = pushHits.slice(since).find(h => h.method === 'GET');
    check(
      "the device check lists this person's push devices and leaves out email subscriptions",
      r.status === 200 && r.json?.devices?.length === 1 && r.json.devices[0].id === 'sub-mock-1' && r.json.devices[0].kind === 'chrome' && r.json.devices[0].enabled === true && r.json.devices[0].os === 'Android 14',
      show(r),
    );
    check('...and never sends the push address (or anyone\'s email) to the browser', !r.text.includes('SECRET-PUSH-ADDRESS') && !r.text.includes('fcm.example') && !r.text.includes('someone@example') && !/token/i.test(r.text), r.text.slice(0, 200));
    check('it asks OneSignal about exactly this person, with the REST key in the header only', !!hit && hit.url.endsWith(`/users/by/external_id/${meId}`) && hit.auth === `Key ${PUSH_KEY}`, JSON.stringify(hit));
    pushMode = 'nodevice';
    r = await admin.get('/api/push/devices');
    check('a person OneSignal has never heard of has no devices (not an error)', r.status === 200 && Array.isArray(r.json?.devices) && r.json.devices.length === 0, show(r));
    pushMode = 'error';
    r = await admin.get('/api/push/devices');
    check('if OneSignal refuses, the check says so plainly (502), without leaking its answer', r.status === 502 && r.json?.code === 'PUSH_FAILED' && !r.text.includes('Invalid REST API key'), show(r));
    pushMode = 'ok';

    since = pushHits.length;
    r = await admin.post('/api/sessions', pushBody);
    const pid = r.json?.session?.id;
    if (pid) created.sessions.push(pid);
    hit = await waitHit(since, h => title(h).includes(pushTeam));
    check('adding a workout for today notifies the others: "New workout"', r.status === 200 && !!hit && title(hit).startsWith('New workout'), `${show(r)} ${JSON.stringify(hit)}`);
    check('...everyone but the person who made the change', !!hit && ids(hit).includes(otherId) && !ids(hit).includes(meId), JSON.stringify(ids(hit)));
    check('...with the topic set so a newer one replaces the older', hit?.body?.web_push_topic === `workout-${pid}`, hit?.body?.web_push_topic);

    since = pushHits.length;
    r = await admin.post('/api/sessions', { ...pushBody, date: addDays(TODAY, 6) });
    if (r.json?.session?.id) created.sessions.push(r.json.session.id);
    check('a workout for next week sends nothing', r.status === 200 && (await quiet(since)), `${pushHits.length - since} sent`);

    since = pushHits.length;
    r = await admin.put(`/api/sessions/${pid}`, pushBody);
    check('saving without changing anything sends nothing', r.status === 200 && (await quiet(since)), `${pushHits.length - since} sent`);

    since = pushHits.length;
    r = await admin.put(`/api/sessions/${pid}`, { ...pushBody, title: 'Push drill v2' });
    hit = await waitHit(since, h => title(h).includes(pushTeam));
    check('changing a workout for today: "Workout updated" with the new title', r.status === 200 && !!hit && title(hit).startsWith('Workout updated') && /Push drill v2/.test(hit.body.contents.en), JSON.stringify(hit?.body?.contents));

    since = pushHits.length;
    r = await admin.put(`/api/sessions/${pid}`, { ...pushBody, title: 'Push drill v2', date: addDays(TODAY, 6) });
    hit = await waitHit(since, h => title(h).includes(pushTeam));
    check('moving a workout away from today counts as removed for today', r.status === 200 && !!hit && title(hit).startsWith('Workout removed') && /^Today/.test(hit.body.contents.en), JSON.stringify(hit?.body));

    since = pushHits.length;
    r = await admin.put(`/api/sessions/${pid}`, { ...pushBody, title: 'Push drill v2', date: tomorrow });
    hit = await waitHit(since, h => title(h).includes(pushTeam));
    check('moving it to tomorrow tells people it is on tomorrow', r.status === 200 && !!hit && /^Tomorrow/.test(hit.body.contents.en), JSON.stringify(hit?.body?.contents));

    since = pushHits.length;
    r = await admin.del(`/api/sessions/${pid}`);
    hit = await waitHit(since, h => title(h).includes(pushTeam));
    check('deleting a workout for tomorrow: "Workout removed"', r.status === 200 && !!hit && title(hit).startsWith('Workout removed'), JSON.stringify(hit?.body?.headings));

    since = pushHits.length;
    r = await admin.post('/api/sessions/copy', { from: TODAY, to: addDays(TODAY, 2) });
    (r.json?.sessions ?? []).forEach(s => created.sessions.push(s.id));
    check('copying a day onto a day two days away sends nothing', r.status === 200 && (await quiet(since)), `${pushHits.length - since} sent`);

    since = pushHits.length;
    r = await admin.post('/api/sessions/copy', { from: TODAY, to: tomorrow });
    (r.json?.sessions ?? []).forEach(s => created.sessions.push(s.id));
    await sleep(1500);
    const copyHits = pushHits.slice(since);
    check('copying a whole day onto tomorrow sends ONE message, not one per team', r.status === 200 && copyHits.length === 1 && /workouts? added · Tomorrow/.test(title(copyHits[0])), `${copyHits.length} sent: ${copyHits.map(title).join(' | ')}`);

    r = await admin.patch(`/api/users/${otherId}`, { active: false });
    since = pushHits.length;
    const quietTeam = `Push Quiet ${stamp}`;
    r = await admin.post('/api/sessions', { ...pushBody, team: quietTeam });
    if (r.json?.session?.id) created.sessions.push(r.json.session.id);
    hit = await waitHit(since, h => title(h).includes(quietTeam));
    check('deactivated people are not notified', !!hit && !ids(hit).includes(otherId), JSON.stringify(ids(hit)));

    pushMode = 'nodevice';
    r = await admin.post('/api/push/test');
    check('nobody has turned notifications on -> the test route explains it (409 NO_DEVICE)', r.status === 409 && r.json?.code === 'NO_DEVICE', show(r));

    pushMode = 'error';
    r = await admin.post('/api/push/test');
    check('OneSignal rejecting the request -> a clear error (502), not a crash', r.status === 502 && r.json?.code === 'PUSH_FAILED' && !JSON.stringify(r.json).includes(PUSH_KEY), show(r));
    since = pushHits.length;
    r = await admin.post('/api/sessions', { ...pushBody, team: `Push Down ${stamp}` });
    if (r.json?.session?.id) created.sessions.push(r.json.session.id);
    const sawDown = await waitHit(since, h => title(h).includes(`Push Down ${stamp}`));
    check('saving a workout still works when OneSignal is down', r.status === 200 && !!r.json?.session?.id && !!sawDown, show(r));
    pushMode = 'ok';

    let rl;
    for (let i = 0; i < 8; i++) {
      rl = await admin.post('/api/push/test');
      if (rl.status === 429) break;
    }
    check('pressing "send me a test" over and over is rate limited (429)', rl?.status === 429, show(rl));

    // The morning job emails first and pushes after. Email is switched off in this run, so to reach the push step
    // the daily-email flag is paused for whoever has it on, then put back exactly as it was (even if a check fails).
    const emailOn = ((await db.from('ath_users').select('id').eq('digest_enabled', true)).data ?? []).map(u => u.id);
    try {
      if (emailOn.length) await db.from('ath_users').update({ digest_enabled: false }).in('id', emailOn);
      since = pushHits.length;
      r = await anon.get('/api/cron/digest', { origin: false, headers: { Authorization: `Bearer ${env.CRON_SECRET}` } });
      if (r.status === 200 && !r.json?.skipped) {
        hit = await waitHit(since, h => title(h) === "Today's workouts");
        check('the morning job sends the morning notification to every active person', r.json?.push === 'sent' && !!hit && ids(hit).includes(meId) && !ids(hit).includes(otherId) && /sessions?: /.test(hit.body.contents.en), `${show(r)} ${JSON.stringify(hit?.body)}`);
        since = pushHits.length;
        r = await anon.get('/api/cron/digest', { origin: false, headers: { Authorization: `Bearer ${env.CRON_SECRET}` } });
        check('running the morning job a second time sends nothing more (no duplicate notification)', r.status === 200 && r.json?.skipped === 'already sent today' && (await quiet(since)), `${show(r)} ${pushHits.length - since} sent`);
      } else {
        check('the morning job runs when nobody has the daily email on', false, show(r));
      }
    } finally {
      if (emailOn.length) await db.from('ath_users').update({ digest_enabled: true }).in('id', emailOn);
    }

    // ─────────────────────────────────────────────────────────────────────────
    section('9c. Groups: assignments, Switch groups and "only my groups" (push)');
    const gpw = 'Temp-Pass-1abc';
    const mkCoach = async (tag, name) => {
      const username = `e2e.${tag}.${stamp}`;
      const id = await insertUser({ username, name, email: `${username}@example.invalid`, password: gpw, mustChange: false });
      return { id, username };
    };
    const signInAs = async u => {
      const c = new Client();
      const res = await c.post('/api/auth/login', { username: u.username, password: gpw });
      if (res.status !== 200) throw new Error(`could not sign in ${u.username}: ${res.status}`);
      return c;
    };
    const gc1 = await mkCoach('g1', 'Coach One');
    const gc2 = await mkCoach('g2', 'Coach Two');
    const gc3 = await mkCoach('g3', 'Coach Three');
    const gc4 = await mkCoach('g4', 'Coach Four');
    const c4 = await signInAs(gc4);
    r = await c4.put('/api/me/notifications', { scope: 'mine', events: {} });
    check('a coach can choose to hear only about workouts they are in charge of', r.status === 200 && r.json?.prefs?.scope === 'mine', show(r));

    const gTeam = `Switch Team ${stamp}`;
    const gA = { id: 'ga', name: 'Group A', coachIds: [gc1.id, gc2.id] };
    const gB = { id: 'gb', name: 'Group B', coachIds: [gc2.id] };
    const gBody = { ...sessionBody, team: gTeam, title: 'Rotation', groups: [gA, gB] };
    since = pushHits.length;
    r = await admin.post('/api/sessions', gBody);
    const gsid = r.json?.session?.id;
    if (gsid) created.sessions.push(gsid);
    await sleep(2200);
    let batch = pushHits.slice(since);
    const assignedHits = batch.filter(h => title(h).startsWith("You're assigned"));
    const assignedFor = id => assignedHits.find(h => ids(h).length === 1 && ids(h)[0] === id);
    check('putting coaches in groups tells each new coach, once', r.status === 200 && assignedHits.length === 2, `${show(r)} ${assignedHits.length} assignment messages`);
    check('...Coach One is told about Group A only', /Group A/.test(assignedFor(gc1.id)?.body?.contents?.en ?? '') && !/Group B/.test(assignedFor(gc1.id)?.body?.contents?.en ?? ''), JSON.stringify(assignedFor(gc1.id)?.body?.contents));
    check('...Coach Two is told about both groups, in one message', /Group A, Group B/.test(assignedFor(gc2.id)?.body?.contents?.en ?? ''), JSON.stringify(assignedFor(gc2.id)?.body?.contents));
    check('...and the person who made the assignment is not told', !assignedHits.some(h => ids(h).includes(meId)));
    const newHit = batch.find(h => title(h).startsWith('New workout') && title(h).includes(gTeam));
    check(
      'the "New workout" message reaches the coaches and people who see everything, but not a coach on "only my groups" who is in none',
      !!newHit && ids(newHit).includes(gc1.id) && ids(newHit).includes(gc3.id) && !ids(newHit).includes(gc4.id) && !ids(newHit).includes(meId),
      JSON.stringify(ids(newHit)),
    );

    since = pushHits.length;
    const gB2 = { ...gB, coachIds: [gc2.id, gc3.id] };
    r = await admin.put(`/api/sessions/${gsid}`, { ...gBody, groups: [gA, gB2] });
    await sleep(2200);
    batch = pushHits.slice(since);
    check(
      'adding a coach to a group tells only that coach (and is not announced as a changed workout)',
      r.status === 200 && batch.length === 1 && title(batch[0]).startsWith("You're assigned") && ids(batch[0]).length === 1 && ids(batch[0])[0] === gc3.id && /Group B/.test(batch[0].body.contents.en),
      `${show(r)} ${batch.map(title).join(' | ')}`,
    );

    // Coaches on Site (PUT /groups) tells a newly added coach too, but never announces a changed workout
    since = pushHits.length;
    const gB3 = { ...gB2, coachIds: [gc2.id, gc3.id, gc4.id] };
    r = await admin.put(`/api/sessions/${gsid}/groups`, { groups: [gA, gB3] });
    await sleep(2200);
    batch = pushHits.slice(since);
    check(
      'Coaches on Site tells only the newly added coach, and does not announce a changed workout',
      r.status === 200 && batch.length === 1 && title(batch[0]).startsWith("You're assigned") && ids(batch[0]).length === 1 && ids(batch[0])[0] === gc4.id && /Group B/.test(batch[0].body.contents.en),
      `${show(r)} ${batch.map(title).join(' | ')}`,
    );
    since = pushHits.length;
    r = await admin.put(`/api/sessions/${gsid}/groups`, { groups: [gA, gB2] });
    check('taking a coach off a group tells nobody', r.status === 200 && (await quiet(since)), `${show(r)} ${pushHits.length - since} sent`);
    since = pushHits.length;
    const gBodyNoGroups = { ...gBody };
    delete gBodyNoGroups.groups;
    r = await admin.put(`/api/sessions/${gsid}`, { ...gBodyNoGroups, title: 'Rotation (edited)' });
    await sleep(2200);
    batch = pushHits.slice(since);
    check(
      'editing the workout without groups announces the change, sends no "you are assigned" messages, and keeps the coaches',
      r.status === 200 && batch.some(h => title(h).startsWith('Workout updated')) && !batch.some(h => title(h).startsWith("You're assigned")) && r.json?.session?.groups?.length === 2,
      `${show(r)} ${batch.map(title).join(' | ')}`,
    );

    // Switch groups
    const tv2r = await admin.post('/api/tvs', { name: `E2E Switch TV ${stamp}` });
    const tv2id = tv2r.json?.tv?.id;
    if (tv2id) created.tvs.push(tv2id);
    check('a second TV is created for the Switch groups checks', !!tv2id, show(tv2r));
    r = await anon.post(`/api/tvs/${tv2id}/switch-groups`);
    check('Switch groups needs a sign-in (401)', r.status === 401, show(r));
    r = await tv.post(`/api/tvs/${tv2id}/switch-groups`);
    check('a TV screen (signed in as no one) cannot send the coach alert (401)', r.status === 401, show(r));
    r = await admin.post(`/api/tvs/${tv2id}/switch-groups`);
    check('with nothing running it says so (409 NOT_RUNNING) and alerts nobody', r.status === 409 && r.json?.code === 'NOT_RUNNING', show(r));
    r = await admin.post('/api/tvs/00000000-0000-4000-8000-000000000000/switch-groups');
    check('an unknown TV is 404', r.status === 404, show(r));

    // 1 minute warning: the heads-up before the switch
    r = await anon.post(`/api/tvs/${tv2id}/switch-warning`);
    check('1 minute warning needs a sign-in (401)', r.status === 401, show(r));
    r = await tv.post(`/api/tvs/${tv2id}/switch-warning`);
    check('a TV screen (signed in as no one) cannot send the 1 minute warning (401)', r.status === 401, show(r));
    r = await admin.post(`/api/tvs/${tv2id}/switch-warning`);
    check('1 minute warning with nothing running says so (409 NOT_RUNNING) and warns nobody', r.status === 409 && r.json?.code === 'NOT_RUNNING', show(r));
    r = await admin.post('/api/tvs/00000000-0000-4000-8000-000000000000/switch-warning');
    check('1 minute warning for an unknown TV is 404', r.status === 404, show(r));

    r = await admin.post(`/api/tvs/${tv2id}/command`, { type: 'start', sessionId: gsid });
    check('start the grouped workout on the second TV', r.status === 200 && r.json?.state?.status === 'running', show(r));
    since = pushHits.length;
    r = await admin.post(`/api/tvs/${tv2id}/switch-groups`);
    check('Switch groups reports the three coaches in charge and that all three were alerted', r.status === 200 && r.json?.assigned === 3 && r.json?.notified === 3 && r.json?.push === true, show(r));
    await sleep(2200);
    let sw = pushHits.slice(since).filter(h => h.body?.data?.kind === 'switch-groups');
    check('three urgent alerts go out (one for each different set of groups)', sw.length === 3 && sw.every(h => h.body.priority === 10 && h.body.ttl === 120 && !h.body.web_push_topic && /^SWITCH GROUPS NOW/.test(title(h))), `${sw.length}: ${JSON.stringify(sw.map(h => [h.body.priority, h.body.ttl, title(h)]))}`);
    check('only the coaches in charge are alerted, and nobody else', JSON.stringify(sw.flatMap(ids).sort()) === JSON.stringify([gc1.id, gc2.id, gc3.id].sort()), JSON.stringify(sw.flatMap(ids)));
    const swFor = id => sw.find(h => ids(h).includes(id))?.body?.contents?.en ?? '';
    check('each coach is told about their own group(s)', /Group A\)/.test(swFor(gc1.id)) && !/Group B/.test(swFor(gc1.id)) && /Group A, Group B/.test(swFor(gc2.id)) && /Group B\)/.test(swFor(gc3.id)) && !/Group A/.test(swFor(gc3.id)), [gc1, gc2, gc3].map(c => swFor(c.id)).join(' | '));
    r = await admin.get(`/api/tvs/${tv2id}/state`);
    check('the TV is told to flash and sound the alarm (a fresh signal, same block still running)', r.status === 200 && Math.abs((r.json?.state?.signal?.at ?? 0) - Date.now()) < 15_000 && r.json?.state?.status === 'running' && r.json?.state?.stepIndex === 0, show(r));

    const c1 = await signInAs(gc1);
    r = await c1.put('/api/me/notifications', { scope: 'all', events: { switchGroups: { push: false } } });
    check('a coach can turn the Switch groups alert off for themselves', r.status === 200 && r.json?.prefs?.events?.switchGroups?.push === false, show(r));
    since = pushHits.length;
    r = await admin.post(`/api/tvs/${tv2id}/switch-groups`);
    await sleep(2200);
    sw = pushHits.slice(since).filter(h => h.body?.data?.kind === 'switch-groups');
    check('and is then skipped: three assigned, two alerted', r.status === 200 && r.json?.assigned === 3 && r.json?.notified === 2 && !sw.flatMap(ids).includes(gc1.id), `${show(r)} ${JSON.stringify(sw.flatMap(ids))}`);

    // 1 minute warning while the grouped workout runs: the same coaches, its own switch, and the TV is left alone
    r = await admin.get(`/api/tvs/${tv2id}/state`);
    const signalBefore = r.json?.state?.signal?.at ?? null;
    since = pushHits.length;
    r = await admin.post(`/api/tvs/${tv2id}/switch-warning`);
    check('1 minute warning reports the three coaches in charge and that all three were warned', r.status === 200 && r.json?.assigned === 3 && r.json?.notified === 3 && r.json?.push === true, show(r));
    await sleep(2200);
    let wn = pushHits.slice(since).filter(h => h.body?.data?.kind === 'switch-warning');
    check('three urgent warnings go out (one for each different set of groups)', wn.length === 3 && wn.every(h => h.body.priority === 10 && h.body.ttl === 120 && !h.body.web_push_topic && /^1 MINUTE TO SWITCH/.test(title(h))), `${wn.length}: ${JSON.stringify(wn.map(h => [h.body.priority, h.body.ttl, title(h)]))}`);
    check('only the coaches in charge are warned, and nobody else', JSON.stringify(wn.flatMap(ids).sort()) === JSON.stringify([gc1.id, gc2.id, gc3.id].sort()), JSON.stringify(wn.flatMap(ids)));
    const wnFor = id => wn.find(h => ids(h).includes(id))?.body?.contents?.en ?? '';
    check('each coach is told about their own group(s)', /Group A\)/.test(wnFor(gc1.id)) && !/Group B/.test(wnFor(gc1.id)) && /Group A, Group B/.test(wnFor(gc2.id)) && /Group B\)/.test(wnFor(gc3.id)) && !/Group A/.test(wnFor(gc3.id)) && /1 minute/.test(wnFor(gc1.id)), [gc1, gc2, gc3].map(c => wnFor(c.id)).join(' | '));
    check('the warning is not the switch alarm: no Switch groups alert goes out with it', pushHits.slice(since).filter(h => h.body?.data?.kind === 'switch-groups').length === 0, JSON.stringify(pushHits.slice(since).map(h => h.body?.data?.kind)));
    r = await admin.get(`/api/tvs/${tv2id}/state`);
    check('the TV is left alone: no new flash signal, and the same block is still running', (r.json?.state?.signal?.at ?? null) === signalBefore && r.json?.state?.status === 'running' && r.json?.state?.stepIndex === 0, show(r));
    r = await c1.put('/api/me/notifications', { scope: 'all', events: { switchGroups: { push: false }, switchWarning: { push: false } } });
    check('a coach can turn the 1 minute warning off for themselves', r.status === 200 && r.json?.prefs?.events?.switchWarning?.push === false, show(r));
    since = pushHits.length;
    r = await admin.post(`/api/tvs/${tv2id}/switch-warning`);
    await sleep(2200);
    wn = pushHits.slice(since).filter(h => h.body?.data?.kind === 'switch-warning');
    check('and is then skipped: three assigned, two warned', r.status === 200 && r.json?.assigned === 3 && r.json?.notified === 2 && !wn.flatMap(ids).includes(gc1.id), `${show(r)} ${JSON.stringify(wn.flatMap(ids))}`);

    r = await admin.post(`/api/tvs/${tv2id}/command`, { type: 'start', sessionId: sid });
    since = pushHits.length;
    r = await admin.post(`/api/tvs/${tv2id}/switch-groups`);
    check('a workout with no groups: the TV still flashes, nobody is alerted', r.status === 200 && r.json?.assigned === 0 && r.json?.notified === 0 && (await quiet(since)), `${show(r)} ${pushHits.length - since} sent`);

    since = pushHits.length;
    r = await admin.post(`/api/tvs/${tv2id}/switch-warning`);
    check('1 minute warning on a workout with no groups: nobody is warned', r.status === 200 && r.json?.assigned === 0 && r.json?.notified === 0 && (await quiet(since)), `${show(r)} ${pushHits.length - since} sent`);

    pushMode = 'error';
    r = await admin.post(`/api/tvs/${tv2id}/command`, { type: 'start', sessionId: gsid });
    r = await admin.post(`/api/tvs/${tv2id}/switch-groups`);
    check('if the notification service is down the button still works (the TV flashes)', r.status === 200 && r.json?.ok === true, show(r));
    r = await admin.post(`/api/tvs/${tv2id}/switch-warning`);
    check('and so does the 1 minute warning (it just cannot reach phones)', r.status === 200 && r.json?.ok === true, show(r));
    pushMode = 'ok';

    let rl2;
    for (let i = 0; i < 14; i++) {
      rl2 = await admin.post(`/api/tvs/${tv2id}/switch-groups`);
      if (rl2.status === 429) break;
    }
    check('pressing Switch groups over and over is rate limited (429)', rl2?.status === 429, show(rl2));
    let rl3;
    for (let i = 0; i < 14; i++) {
      rl3 = await admin.post(`/api/tvs/${tv2id}/switch-warning`);
      if (rl3.status === 429) break;
    }
    check('pressing 1 minute warning over and over is rate limited (429), separately from Switch groups', rl3?.status === 429, show(rl3));

    // "Only my groups"
    since = pushHits.length;
    r = await admin.put(`/api/sessions/${gsid}`, { ...gBody, title: 'Rotation v2', groups: [gA, gB2] });
    hit = await waitHit(since, h => title(h).startsWith('Workout updated') && title(h).includes(gTeam));
    check(
      'an update reaches the coaches of the groups and people who see everything, but not a coach on "only my groups" who is in none',
      r.status === 200 && !!hit && ids(hit).includes(gc2.id) && ids(hit).includes(gc3.id) && !ids(hit).includes(gc4.id),
      JSON.stringify(ids(hit)),
    );

    const c3 = await signInAs(gc3);
    r = await c3.put('/api/me/notifications', { scope: 'mine', events: {} });
    await db.from('ath_digest_log').delete().eq('digest_date', TODAY); // let the morning job run once more
    const emailOn2 = ((await db.from('ath_users').select('id').eq('digest_enabled', true)).data ?? []).map(u => u.id);
    try {
      if (emailOn2.length) await db.from('ath_users').update({ digest_enabled: false }).in('id', emailOn2);
      since = pushHits.length;
      r = await anon.get('/api/cron/digest', { origin: false, headers: { Authorization: `Bearer ${env.CRON_SECRET}` } });
      await sleep(2500);
      const morning = pushHits.slice(since).filter(h => title(h) === "Today's workouts");
      const shared = morning.find(h => ids(h).includes(meId));
      const personal = morning.find(h => ids(h).length === 1 && ids(h)[0] === gc3.id);
      check('the morning job gives people who see everything one shared message', r.status === 200 && !!shared && !ids(shared).includes(gc3.id) && !ids(shared).includes(gc4.id), `${show(r)} ${JSON.stringify(morning.map(ids))}`);
      check('...gives a coach on "only my groups" a message about only their own workout', !!personal && personal.body.contents.en === `1 session: ${gTeam}`, JSON.stringify(personal?.body?.contents));
      check('...and tells a coach on "only my groups" who has no workout today nothing', !morning.some(h => ids(h).includes(gc4.id)), JSON.stringify(morning.map(ids)));
    } finally {
      if (emailOn2.length) await db.from('ath_users').update({ digest_enabled: true }).in('id', emailOn2);
    }
  }

  section('9d. Notification choices');
  r = await anon.get('/api/me/notifications');
  check('choices need a sign-in (401)', r.status === 401, show(r));
  r = await admin.get('/api/me/notifications');
  const evs = r.json?.prefs?.events ?? {};
  check(
    'a new account starts with the sensible defaults (workout messages and the morning schedule by push, no email for workout changes, no alarm email)',
    r.status === 200 && r.json?.prefs?.scope === 'all' && evs.workoutAdded?.push === true && evs.workoutAdded?.email === false && evs.morning?.push === true && evs.switchGroups?.push === true && evs.switchGroups?.email === false && Object.keys(evs).length >= 10,
    show(r),
  );
  await admin.patch('/api/me', { digestEnabled: true }); // so turning the morning email off below is a real change
  r = await admin.put('/api/me/notifications', { scope: 'mine', events: { workoutAdded: { push: false, email: true }, switchGroups: { email: true }, morning: { email: false } } });
  check(
    'save choices; asking for an email version of the alarm (which does not exist) stays off',
    r.status === 200 && r.json?.prefs?.scope === 'mine' && r.json.prefs.events.workoutAdded.push === false && r.json.prefs.events.workoutAdded.email === true && r.json.prefs.events.switchGroups.email === false,
    show(r),
  );
  r = await admin.get('/api/me/notifications');
  check('the choices persist', r.json?.prefs?.scope === 'mine' && r.json.prefs.events.workoutAdded.push === false && r.json.prefs.events.morning.email === false, show(r));
  const prefRow = (await db.from('ath_users').select('*').eq('id', meId).single()).data;
  check('they are stored encrypted, and turning off the morning email also turns off the long-standing daily-email switch', prefRow?.notify_prefs_enc?.startsWith('v1.') && !JSON.stringify(prefRow).includes('workoutAdded') && prefRow.digest_enabled === false, JSON.stringify({ enc: prefRow?.notify_prefs_enc?.slice(0, 8), digest: prefRow?.digest_enabled }));
  r = await admin.patch('/api/me', { digestEnabled: true });
  r = await admin.get('/api/me/notifications');
  check('the older daily-email switch and the new list always agree', r.json?.prefs?.events?.morning?.email === true, show(r));
  for (const [what, body] of [
    ['an unknown kind of message', { scope: 'all', events: { notAnEvent: { push: true } } }],
    ['an unknown channel', { scope: 'all', events: { morning: { sms: true } } }],
    ['a non-yes/no value', { scope: 'all', events: { morning: { push: 'yes' } } }],
    ['a bad "which workouts" value', { scope: 'everyone', events: {} }],
    ['extra fields', { scope: 'all', events: {}, admin: true }],
    ['a missing "which workouts" value', { events: {} }],
  ]) {
    r = await admin.put('/api/me/notifications', body);
    check(`${what} is rejected`, r.status === 400, show(r));
  }
  r = await admin.put('/api/me/notifications', { scope: 'all', events: {} });
  r = await admin.get('/api/me/notifications');
  check('sending nothing back puts every choice back to the defaults', r.json?.prefs?.scope === 'all' && r.json.prefs.events.workoutAdded.push === true && r.json.prefs.events.workoutAdded.email === false, show(r));
  r = await anon.post('/api/me/test-email');
  check('the test email button needs a sign-in (401)', r.status === 401, show(r));
  r = await admin.post('/api/me/test-email');
  check('the test email explains why it cannot send (email not set up, or this account has only a placeholder address)', (r.status === 503 && r.json?.code === 'EMAIL_NOT_CONFIGURED') || (r.status === 400 && r.json?.code === 'PLACEHOLDER_EMAIL'), show(r));

  section('10. Sign out');
  // The cookie that clears the session must carry the same attributes as the one that set it. Browsers ignore a bare
  // "delete" for a __Host- cookie (production), which leaves the person signed in.
  const flags = sc =>
    sc
      .split(';')
      .slice(1)
      .map(s => s.trim().toLowerCase())
      .filter(a => !/^(max-age|expires)=/.test(a))
      .sort()
      .join('|');
  const loginAgain = new Client();
  const li = await loginAgain.post('/api/auth/login', { username: ADMIN.username, password: NEWPASS });
  const setSc = li.setCookie.find(c => /ath_session=/.test(c)) ?? '';
  r = await loginAgain.post('/api/auth/logout');
  const clearSc = r.setCookie.find(c => /ath_session=/.test(c)) ?? '';
  check('sign out clears the cookie (empty value, expired, Max-Age=0)', r.status === 200 && /ath_session=;/.test(clearSc) && /max-age=0/i.test(clearSc), clearSc);
  check('the clearing cookie has the same Path/HttpOnly/SameSite/Secure flags as the sign-in cookie', !!setSc && flags(setSc) === flags(clearSc), `${flags(setSc)}  vs  ${flags(clearSc)}`);
  r = await loginAgain.get('/api/me');
  check('the cleared session no longer works', r.status === 401, show(r));
  r = await admin.post('/api/auth/logout');
  check('sign out', r.status === 200, show(r));
  r = await admin.get('/api/me');
  check('after sign out the API is closed again', r.status === 401, show(r));
}

async function cleanup() {
  try {
    if (created.tvs.length) await db.from('ath_tvs').delete().in('id', created.tvs);
    if (created.sessions.length) await db.from('ath_team_sessions').delete().in('id', created.sessions);
    if (created.messages.length) await db.from('ath_messages').delete().in('id', created.messages);
    // Presets and folders made by the preset checks belong to the test admin too.
    if (created.users.length) await db.from('ath_presets').delete().in('created_by', created.users);
    if (created.users.length) await db.from('ath_preset_folders').delete().in('created_by', created.users);
    // Coach presets too (if the database has that table yet; if not, the delete just reports an error that we ignore).
    if (created.users.length) await db.from('ath_group_presets').delete().in('created_by', created.users);
    // Sessions created by the "copy a day" test belong to the test admin; sweep anything it created.
    if (created.users.length) await db.from('ath_team_sessions').delete().in('created_by', created.users);
    if (created.users.length) await db.from('ath_users').delete().in('id', created.users);
    await db.from('ath_audit_log').delete().gte('created_at', startedAt);
    await db.from('ath_login_attempts').delete().gte('created_at', startedAt);
    await db.from('ath_digest_log').delete().gte('sent_at', startedAt);
    console.log('\nCleaned up all test data.');
  } catch (e) {
    console.error('\nCLEANUP FAILED (remove e2e rows by hand):', e.message);
  }
}

try {
  await main();
} catch (e) {
  failed++;
  failures.push('script crashed');
  console.error('\nTest script crashed:', e);
} finally {
  await cleanup();
  pushServer?.close();
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) {
  console.log('Failed:\n - ' + failures.join('\n - '));
  process.exit(1);
}
