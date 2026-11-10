import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSessionToken, SESSION_TTL_SEC, sessionCookieAttributes, sessionCookieName, verifySessionToken } from '@/lib/session-token';
import { generateTempPassword, hashPassword, passwordProblem, verifyPassword } from '@/lib/password';

afterEach(() => vi.unstubAllEnvs());

const UID = '123e4567-e89b-42d3-a456-426614174000';
const NOW = 1_800_000_000_000;

describe('session tokens', () => {
  it('verifies a freshly issued token', () => {
    const p = verifySessionToken(createSessionToken(UID, 3, NOW), NOW + 1000);
    expect(p).toMatchObject({ uid: UID, sv: 3 });
    expect(p!.exp - p!.iat).toBe(SESSION_TTL_SEC);
  });

  it('expires after 24 hours', () => {
    const t = createSessionToken(UID, 1, NOW);
    expect(verifySessionToken(t, NOW + (SESSION_TTL_SEC - 1) * 1000)).not.toBeNull();
    expect(verifySessionToken(t, NOW + SESSION_TTL_SEC * 1000)).toBeNull();
  });

  it('rejects a changed payload or signature', () => {
    const [body, sig] = createSessionToken(UID, 1, NOW).split('.');
    const forged = Buffer.from(JSON.stringify({ uid: 'other', sv: 1, iat: NOW / 1000, exp: NOW / 1000 + 99999 })).toString('base64url');
    expect(verifySessionToken(`${forged}.${sig}`, NOW)).toBeNull();
    expect(verifySessionToken(`${body}.${sig.slice(0, -2)}AA`, NOW)).toBeNull();
    expect(verifySessionToken(`${body}.`, NOW)).toBeNull();
  });

  it('rejects tokens signed with another secret', () => {
    const t = createSessionToken(UID, 1, NOW);
    vi.stubEnv('SESSION_SECRET', 'a'.repeat(64));
    expect(verifySessionToken(t, NOW)).toBeNull();
  });

  it('rejects garbage without throwing', () => {
    for (const bad of [undefined, null, '', '.', 'abc', 'a.b.c', 'e30.', 'x'.repeat(5000), '{"uid":"x"}']) {
      expect(verifySessionToken(bad as string, NOW)).toBeNull();
    }
  });

  it('refuses to operate without a valid SESSION_SECRET', () => {
    vi.stubEnv('SESSION_SECRET', 'short');
    expect(() => createSessionToken(UID, 1, NOW)).toThrow(/SESSION_SECRET/);
  });

  it('uses the __Host- cookie prefix only in production', () => {
    expect(sessionCookieName()).toBe('ath_session');
    vi.stubEnv('VERCEL_ENV', 'production');
    expect(sessionCookieName()).toBe('__Host-ath_session');
  });

  it('a __Host- cookie is always Secure, host-only and at "/" (so the cookie that clears it is not ignored by browsers)', () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    // even if NODE_ENV were not "production", the __Host- prefix requires Secure or the browser drops the cookie
    vi.stubEnv('NODE_ENV', 'development');
    const a = sessionCookieAttributes(sessionCookieName());
    expect(a).toMatchObject({ httpOnly: true, secure: true, sameSite: 'lax', path: '/' });
    expect(a).not.toHaveProperty('domain');
  });

  it('the plain cookie is Secure whenever the app runs in production mode', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(sessionCookieAttributes('ath_session')).toMatchObject({ httpOnly: true, secure: true, path: '/' });
    vi.stubEnv('NODE_ENV', 'development');
    expect(sessionCookieAttributes('ath_session').secure).toBe(false); // local http development
  });
});

describe('passwords', () => {
  it('hashes with bcrypt and verifies', async () => {
    const h = await hashPassword('Correct-Horse-9');
    expect(h).toMatch(/^\$2[aby]\$12\$/);
    expect(await verifyPassword('Correct-Horse-9', h)).toBe(true);
    expect(await verifyPassword('correct-horse-9', h)).toBe(false);
  });

  it('never accepts a password for an unknown user, but still does the work', async () => {
    expect(await verifyPassword('anything-at-all-1', null)).toBe(false);
  });

  it('rejects passwords over 72 bytes (bcrypt would silently truncate them)', async () => {
    const h = await hashPassword('a1'.repeat(30));
    expect(await verifyPassword('a1'.repeat(30) + 'x'.repeat(40), h)).toBe(false);
    expect(passwordProblem('a1'.repeat(40))).toMatch(/at most/);
  });

  it('uses the simple department rule: anything with at least 4 characters', () => {
    expect(passwordProblem('')).toMatch(/at least 4/);
    expect(passwordProblem('abc')).toMatch(/at least 4/);
    for (const ok of ['abcd', '1234', 'gym1', 'password', 'football', '    ', 'Tr1ceps-Curl-Day', 'ünïcödé!']) {
      expect(passwordProblem(ok)).toBeNull();
    }
  });

  it('generates readable, unique temporary passwords that pass the policy', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const p = generateTempPassword();
      expect(p).toMatch(/^[A-Za-z2-9]{4}-[A-Za-z2-9]{4}-[A-Za-z2-9]{4}$/);
      expect(p).not.toMatch(/[01OIl]/);
      expect(/[A-Z]/.test(p) && /[a-z]/.test(p) && /[2-9]/.test(p)).toBe(true);
      expect(passwordProblem(p)).toBeNull();
      seen.add(p);
    }
    expect(seen.size).toBe(200);
  });
});
