// Deliberately free of `server-only` and lib/env so proxy.ts can import it.
import { createHmac, timingSafeEqual } from 'node:crypto';

export interface SessionPayload {
  uid: string;
  /** Matches users.session_version; bumping it signs the person out everywhere. */
  sv: number;
  iat: number;
  exp: number;
}

export const SESSION_TTL_SEC = 60 * 60 * 24; // 24 hours

/** `__Host-` pins the cookie to this exact host over HTTPS with no Domain attribute (production only; it requires Secure). */
export function sessionCookieName(): string {
  return process.env.VERCEL_ENV === 'production' ? '__Host-ath_session' : 'ath_session';
}

/**
 * Attributes of the session cookie. The cookie that CLEARS it (sign out) must carry exactly the same ones: browsers ignore a
 * `__Host-` cookie that is not Secure, so a bare "delete" is thrown away and the person silently stays signed in.
 */
export function sessionCookieAttributes(name: string = sessionCookieName()) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production' || name.startsWith('__Host-'),
    sameSite: 'lax' as const,
    path: '/',
  };
}

function secret(): string {
  const s = process.env.SESSION_SECRET;
  if (!s || !/^[0-9a-fA-F]{64}$/.test(s)) throw new Error('SESSION_SECRET must be 64 hex characters');
  return s;
}

function sign(data: string): string {
  return createHmac('sha256', secret()).update(data).digest('base64url');
}

export function createSessionToken(uid: string, sv: number, nowMs: number = Date.now()): string {
  const iat = Math.floor(nowMs / 1000);
  const payload: SessionPayload = { uid, sv, iat, exp: iat + SESSION_TTL_SEC };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${sign(body)}`;
}

export function verifySessionToken(token: string | undefined | null, nowMs: number = Date.now()): SessionPayload | null {
  try {
    if (!token || typeof token !== 'string' || token.length > 1024) return null;
    const dot = token.lastIndexOf('.');
    if (dot < 1) return null;
    const body = token.slice(0, dot);
    const given = Buffer.from(token.slice(dot + 1), 'base64url');
    const expected = Buffer.from(sign(body), 'base64url');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Partial<SessionPayload>;
    if (typeof p.uid !== 'string' || typeof p.sv !== 'number' || typeof p.exp !== 'number' || typeof p.iat !== 'number') return null;
    if (p.exp <= Math.floor(nowMs / 1000)) return null;
    return p as SessionPayload;
  } catch {
    return null;
  }
}
