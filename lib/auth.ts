import 'server-only';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { createSessionToken, SESSION_TTL_SEC, sessionCookieAttributes, sessionCookieName, verifySessionToken } from '@/lib/session-token';
import { findById, toPublic, type PublicUser, type UserRow } from '@/lib/users';

export interface AuthedUser extends PublicUser {
  sessionVersion: number;
}

/** Validates the signed token AND re-checks the database, so deactivated users and old sessions stop working immediately. */
export async function loadUser(token: string | undefined | null): Promise<AuthedUser | null> {
  const payload = verifySessionToken(token);
  if (!payload) return null;
  const row = await findById(payload.uid);
  if (!row || !row.active || row.session_version !== payload.sv) return null;
  return { ...toPublic(row), sessionVersion: row.session_version };
}

/**
 * The signed-in person for the page being drawn. The root layout, the dashboard layout and the page itself all ask,
 * and `cache` makes them share one database lookup per request instead of making three or four identical ones.
 * Only used while drawing pages: nothing that changes the sign-in cookie reads it afterwards in the same request.
 */
export const getSessionUser = cache(async (): Promise<AuthedUser | null> => {
  const jar = await cookies();
  return loadUser(jar.get(sessionCookieName())?.value);
});

export async function startSession(row: UserRow): Promise<void> {
  const jar = await cookies();
  const name = sessionCookieName();
  jar.set(name, createSessionToken(row.id, row.session_version), { ...sessionCookieAttributes(name), maxAge: SESSION_TTL_SEC });
}

export async function endSession(): Promise<void> {
  const jar = await cookies();
  const name = sessionCookieName();
  // Not `jar.delete(name)`: that drops the Secure/HttpOnly/SameSite attributes, and browsers ignore it for a `__Host-` cookie.
  jar.set(name, '', { ...sessionCookieAttributes(name), maxAge: 0, expires: new Date(0) });
}

/** Guard for server-rendered pages. */
export async function requireUserPage(opts: { allowPasswordChange?: boolean } = {}): Promise<AuthedUser> {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  if (user.mustChangePassword && !opts.allowPasswordChange) redirect('/change-password');
  return user;
}
