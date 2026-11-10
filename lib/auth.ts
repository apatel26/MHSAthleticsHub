import 'server-only';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { createSessionToken, SESSION_TTL_SEC, sessionCookieName, verifySessionToken } from '@/lib/session-token';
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

export async function getSessionUser(): Promise<AuthedUser | null> {
  const jar = await cookies();
  return loadUser(jar.get(sessionCookieName())?.value);
}

export async function startSession(row: UserRow): Promise<void> {
  const jar = await cookies();
  jar.set(sessionCookieName(), createSessionToken(row.id, row.session_version), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_TTL_SEC,
  });
}

export async function endSession(): Promise<void> {
  const jar = await cookies();
  jar.delete(sessionCookieName());
}

/** Guard for server-rendered pages. */
export async function requireUserPage(opts: { allowPasswordChange?: boolean } = {}): Promise<AuthedUser> {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  if (user.mustChangePassword && !opts.allowPasswordChange) redirect('/change-password');
  return user;
}
