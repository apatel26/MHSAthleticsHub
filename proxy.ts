import { NextResponse, type NextRequest } from 'next/server';
import { sessionCookieName, verifySessionToken } from '@/lib/session-token';

/**
 * Runs before every page request.
 *  1. Sets a Content-Security-Policy with a fresh nonce (only our own scripts may run).
 *  2. Sends visitors without a valid session cookie away from private pages. This is a fast first gate;
 *     the real authorisation check (database lookup) happens again inside every page and API route.
 */
const PRIVATE_PREFIXES = ['/dashboard', '/change-password'];

function isPrivate(pathname: string): boolean {
  return PRIVATE_PREFIXES.some(p => pathname === p || pathname.startsWith(`${p}/`));
}

function hasValidSession(req: NextRequest): boolean {
  try {
    return verifySessionToken(req.cookies.get(sessionCookieName())?.value) !== null;
  } catch {
    return false; // misconfigured secret: treat as signed out
  }
}

export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const signedIn = hasValidSession(req);

  if (isPrivate(pathname) && !signedIn) {
    return NextResponse.redirect(new URL('/login', req.url));
  }
  // Deliberately NO "already signed in -> send /login to /dashboard" rule here. This check only proves the cookie's signature is
  // genuine, not that the account still works (it may have been turned off, reset, or signed out everywhere). The dashboard page
  // re-checks the database and sends such a cookie to /login, so a rule here made the two bounce forever ("too many redirects").
  // The login page itself does the full check (app/login/page.tsx).

  const nonce = btoa(crypto.randomUUID());
  const dev = process.env.NODE_ENV !== 'production';
  // Only the signed-in dashboard talks to OneSignal (push notifications); the TV and login pages never do.
  const onDashboard = pathname === '/dashboard' || pathname.startsWith('/dashboard/');
  const connect = onDashboard ? `'self' https://onesignal.com https://*.onesignal.com` : `'self'`;
  const csp = [
    `default-src 'self'`,
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? ` 'unsafe-eval'` : ''}`,
    `style-src 'self' 'unsafe-inline'`,
    `img-src 'self' data: blob:`,
    `font-src 'self' data:`,
    `connect-src ${connect}`,
    `worker-src 'self'`, // 'strict-dynamic' would otherwise block the push notification service worker
    `media-src 'self' blob:`,
    `object-src 'none'`,
    `base-uri 'self'`,
    `form-action 'self'`,
    `frame-ancestors 'none'`,
    ...(dev ? [] : ['upgrade-insecure-requests']),
  ].join('; ');

  const requestHeaders = new Headers(req.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('content-security-policy', csp);
  const res = NextResponse.next({ request: { headers: requestHeaders } });
  res.headers.set('content-security-policy', csp);
  return res;
}

export const config = {
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico|logo.svg|ath-polyfills.js|OneSignalSDKWorker.js|.*\\.(?:png|jpg|jpeg|svg|ico|webp|woff2?)$).*)'],
};
