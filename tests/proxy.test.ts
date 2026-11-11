import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { proxy } from '@/proxy';
import { createSessionToken, sessionCookieName } from '@/lib/session-token';

const ORIGIN = 'https://athletics.example';

function visit(path: string, cookie?: string): Response {
  const headers: Record<string, string> = cookie === undefined ? {} : { cookie: `${sessionCookieName()}=${cookie}` };
  return proxy(new NextRequest(`${ORIGIN}${path}`, { headers }));
}

const isRedirect = (res: Response) => res.status >= 300 && res.status < 400;
const passesThrough = (res: Response) => res.headers.get('x-middleware-next') === '1';

// A token with a genuine signature. Whether the account behind it still works is only known to the database,
// which the proxy does not (and must not) consult.
const signedToken = () => createSessionToken('123e4567-e89b-42d3-a456-426614174000', 7);

describe('the front gate (proxy)', () => {
  it('sends a visitor with no cookie, or a junk one, away from private pages', () => {
    for (const path of ['/dashboard', '/dashboard/schedule', '/change-password']) {
      for (const cookie of [undefined, '', 'junk', 'a.b']) {
        const res = visit(path, cookie);
        expect(isRedirect(res), `${path} with cookie ${JSON.stringify(cookie)}`).toBe(true);
        expect(new URL(res.headers.get('location')!).pathname).toBe('/login');
      }
    }
  });

  it('lets a correctly signed cookie through to private pages (the page itself re-checks the database)', () => {
    expect(passesThrough(visit('/dashboard', signedToken()))).toBe(true);
    expect(passesThrough(visit('/dashboard/settings', signedToken()))).toBe(true);
  });

  it('always shows the sign-in page, even with a correctly signed cookie, so a stale cookie can never cause a redirect loop', () => {
    // The loop: /dashboard re-checks the database, rejects the cookie, and sends the visitor to /login.
    // If /login then sent a "signed" visitor back to /dashboard, the browser bounced between the two forever.
    for (const cookie of [undefined, 'junk', signedToken()]) {
      const res = visit('/login', cookie);
      expect(isRedirect(res), `/login with cookie ${cookie === undefined ? 'none' : 'present'}`).toBe(false);
      expect(passesThrough(res)).toBe(true);
    }
  });

  it('sets a fresh per-request nonce in the content security policy', () => {
    const csp = (res: Response) => res.headers.get('content-security-policy') ?? '';
    const a = csp(visit('/login'));
    const b = csp(visit('/login'));
    expect(a).toMatch(/script-src[^;]*'nonce-[A-Za-z0-9+/=]+'/);
    expect(a).not.toBe(b);
  });
});
