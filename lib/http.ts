import 'server-only';
import { NextResponse, type NextRequest } from 'next/server';
import type { z } from 'zod';
import { ApiError } from '@/lib/errors';
import { loadUser, type AuthedUser } from '@/lib/auth';
import { sessionCookieName } from '@/lib/session-token';
import { clientIpFrom } from '@/lib/client-ip';
import { secrets } from '@/lib/env';
import { sha256Hex, safeEqualHex } from '@/lib/crypto';

export { ApiError };

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const MAX_BODY_BYTES = 200_000;

/** Which visitor sent the request (used only for the sign-in and TV-pairing limits). The site is behind Cloudflare: see lib/client-ip.ts. */
export function clientIp(req: NextRequest): string {
  return clientIpFrom(req.headers);
}

/**
 * CSRF defence for state-changing requests: the browser must say the request came from our own origin.
 * Prefers Sec-Fetch-Site; falls back to comparing Origin to Host for older browsers.
 */
export function isSameOrigin(req: NextRequest): boolean {
  const site = req.headers.get('sec-fetch-site');
  if (site) return site === 'same-origin' || site === 'none';
  const origin = req.headers.get('origin');
  const host = req.headers.get('host');
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

function firstIssue(err: z.ZodError): string {
  const i = err.issues[0];
  if (!i) return 'Invalid request';
  const path = i.path.length ? `${i.path.join('.')}: ` : '';
  return `${path}${i.message}`;
}

export async function readJson<T>(req: NextRequest, schema: z.ZodType<T>): Promise<T> {
  const type = (req.headers.get('content-type') ?? '').toLowerCase();
  if (!type.startsWith('application/json')) throw new ApiError(415, 'Expected a JSON request');
  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) throw new ApiError(413, 'That request is too large');
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ApiError(400, 'Invalid JSON');
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new ApiError(400, firstIssue(parsed.error), 'VALIDATION');
  return parsed.data;
}

export function parseQuery<T>(req: NextRequest, schema: z.ZodType<T>): T {
  const parsed = schema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) throw new ApiError(400, firstIssue(parsed.error), 'VALIDATION');
  return parsed.data;
}

function verifyCron(req: NextRequest): void {
  const given = req.headers.get('authorization') ?? '';
  const expected = `Bearer ${secrets.cron()}`;
  if (!safeEqualHex(sha256Hex(given), sha256Hex(expected))) throw new ApiError(401, 'Unauthorized');
}

export function errorResponse(e: unknown): NextResponse {
  if (e instanceof ApiError) {
    return NextResponse.json({ error: e.message, code: e.code }, { status: e.status });
  }
  console.error('[api] unhandled error:', e);
  return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
}

interface Ctx<P> {
  req: NextRequest;
  params: P;
  /** Present when auth is 'user'. */
  user: AuthedUser;
  ip: string;
}

type Result = Response | Record<string, unknown> | void;

/**
 * Wrap an API route. Handles, in order: CSRF check, authentication, forced password change, params,
 * and converts every error into a safe JSON response (internal details are logged, never returned).
 *
 *   auth: 'user'   -> a signed-in person is required (ctx.user is set)
 *   auth: 'public' -> no login; the handler is responsible for its own checks (login, TV pairing...)
 *   auth: 'cron'   -> Vercel Cron bearer secret
 */
export function api<P = Record<string, string>>(
  opts: { auth: 'user'; allowPasswordChange?: boolean },
  handler: (ctx: Ctx<P>) => Promise<Result>,
): (req: NextRequest, ctx: { params: Promise<P> }) => Promise<Response>;
export function api<P = Record<string, string>>(
  opts: { auth: 'public' | 'cron' },
  handler: (ctx: Omit<Ctx<P>, 'user'> & { user: null }) => Promise<Result>,
): (req: NextRequest, ctx: { params: Promise<P> }) => Promise<Response>;
export function api<P = Record<string, string>>(
  opts: { auth: 'user' | 'public' | 'cron'; allowPasswordChange?: boolean },
  handler: (ctx: never) => Promise<Result>,
) {
  return async (req: NextRequest, routeCtx: { params: Promise<P> }): Promise<Response> => {
    try {
      if (!SAFE_METHODS.has(req.method) && opts.auth !== 'cron' && !isSameOrigin(req)) {
        throw new ApiError(403, 'Cross-site request blocked');
      }
      let user: AuthedUser | null = null;
      if (opts.auth === 'user') {
        user = await loadUser(req.cookies.get(sessionCookieName())?.value);
        if (!user) throw new ApiError(401, 'Please sign in', 'UNAUTHENTICATED');
        if (user.mustChangePassword && !opts.allowPasswordChange) {
          throw new ApiError(403, 'You must change your password first', 'PASSWORD_CHANGE_REQUIRED');
        }
      } else if (opts.auth === 'cron') {
        verifyCron(req);
      }
      const params = await routeCtx.params;
      const out = await (handler as (c: unknown) => Promise<Result>)({ req, params, user, ip: clientIp(req) });
      if (out instanceof Response) return out;
      return NextResponse.json(out ?? { ok: true });
    } catch (e) {
      return errorResponse(e);
    }
  };
}
