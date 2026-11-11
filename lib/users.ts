import 'server-only';
import { db, must } from '@/lib/db';
import { ApiError } from '@/lib/errors';
import { blindIndex, decrypt, decryptJson, encrypt, encryptJson } from '@/lib/crypto';
import { generateTempPassword, hashPassword, passwordProblem } from '@/lib/password';
import { overrides, resolvePrefs, type ResolvedPrefs } from '@/lib/notify-prefs';
import type { PasswordOptions } from '@/lib/schemas';

export interface ResolvedCredentials {
  /** Plain password: only ever used to email it or show it once. Never stored. */
  password: string;
  hash: string;
  mustChange: boolean;
  note: string | null;
}

/** Turn the admin's choices into a hash, the forced-change flag and the optional first-login note. */
export async function resolveCredentials(opts: PasswordOptions): Promise<ResolvedCredentials> {
  let password: string;
  let mustChange: boolean;
  if (opts.mode === 'temp') {
    password = generateTempPassword();
    mustChange = true; // a temporary password always has to be replaced
  } else {
    password = opts.password ?? '';
    const problem = passwordProblem(password);
    if (problem) throw new ApiError(400, problem, 'WEAK_PASSWORD');
    mustChange = opts.requireChange;
  }
  return { password, hash: await hashPassword(password), mustChange, note: mustChange && opts.note ? opts.note : null };
}

export const USER_AAD = {
  note: 'ath_users.login_note',
  username: 'ath_users.username',
  fullName: 'ath_users.full_name',
  email: 'ath_users.email',
  prefs: 'ath_users.notify_prefs',
} as const;

export interface UserRow {
  id: string;
  username_idx: string;
  username_enc: string;
  full_name_enc: string;
  email_enc: string;
  email_idx: string;
  password_hash: string;
  must_change_password: boolean;
  active: boolean;
  theme: string;
  digest_enabled: boolean;
  session_version: number;
  last_login_at: string | null;
  /** Encrypted notification choices. Undefined/null until the person changes something (or on a database not yet upgraded). */
  notify_prefs_enc?: string | null;
  created_at: string;
  updated_at: string;
}

export interface PublicUser {
  id: string;
  username: string;
  fullName: string;
  email: string;
  active: boolean;
  mustChangePassword: boolean;
  theme: string;
  digestEnabled: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

// Every column that exists. Naming them one by one would make EVERY page fail ("page could not be loaded") if the
// database has not yet been given a newer column such as notify_prefs_enc; with * the site keeps working and the
// missing column just reads as empty.
const USER_SELECT = '*';

export const normalizeUsername = (s: string): string => s.trim().toLowerCase();
export const normalizeEmail = (s: string): string => s.trim().toLowerCase();

export function toPublic(row: UserRow): PublicUser {
  return {
    id: row.id,
    username: decrypt(row.username_enc, USER_AAD.username),
    fullName: decrypt(row.full_name_enc, USER_AAD.fullName),
    email: decrypt(row.email_enc, USER_AAD.email),
    active: row.active,
    mustChangePassword: row.must_change_password,
    theme: row.theme,
    digestEnabled: row.digest_enabled,
    lastLoginAt: row.last_login_at,
    createdAt: row.created_at,
  };
}

export async function findByUsername(username: string): Promise<UserRow | null> {
  const res = await db().from('ath_users').select(USER_SELECT).eq('username_idx', blindIndex(normalizeUsername(username), 'username')).maybeSingle();
  return must(res, 'find user by username') as UserRow | null;
}

export async function findById(id: string): Promise<UserRow | null> {
  const res = await db().from('ath_users').select(USER_SELECT).eq('id', id).maybeSingle();
  return must(res, 'find user by id') as UserRow | null;
}

export async function listUsers(): Promise<PublicUser[]> {
  const res = await db().from('ath_users').select(USER_SELECT).order('created_at', { ascending: true });
  const rows = (must(res, 'list users') ?? []) as UserRow[];
  return rows.map(toPublic).sort((a, b) => a.fullName.localeCompare(b.fullName));
}

export async function listDigestRecipients(): Promise<PublicUser[]> {
  const res = await db().from('ath_users').select(USER_SELECT).eq('active', true).eq('digest_enabled', true);
  return ((must(res, 'list digest recipients') ?? []) as UserRow[]).map(toPublic);
}

/**
 * What this person chose to be told about, by push and by email. Only the choices they changed are stored; the rest
 * follow the defaults. The long-standing "daily email" switch (digest_enabled) stays the one source of truth for the
 * morning email, so the old switch and the new list can never disagree.
 */
export function getNotifyPrefs(row: UserRow): ResolvedPrefs {
  let stored: unknown = null;
  if (row.notify_prefs_enc) {
    try {
      stored = decryptJson(row.notify_prefs_enc, USER_AAD.prefs);
    } catch (e) {
      console.error('[users] could not read notification choices for', row.id, e instanceof Error ? e.message : e);
    }
  }
  const prefs = resolvePrefs(stored);
  prefs.events.morning.email = row.digest_enabled;
  return prefs;
}

export async function saveNotifyPrefs(id: string, prefs: ResolvedPrefs): Promise<ResolvedPrefs> {
  const stored = overrides(prefs);
  // The morning email lives in digest_enabled, so it is kept out of the stored list.
  const morning = stored.events.morning;
  if (morning) {
    delete morning.email;
    if (morning.push === undefined) delete stored.events.morning;
  }
  const res = await db()
    .from('ath_users')
    .update({ notify_prefs_enc: encryptJson(stored, USER_AAD.prefs), digest_enabled: prefs.events.morning.email })
    .eq('id', id)
    .select(USER_SELECT)
    .maybeSingle();
  const row = must(res, 'save notification choices') as UserRow | null;
  if (!row) throw new ApiError(404, 'User not found');
  return getNotifyPrefs(row);
}

export interface NotifyTarget {
  id: string;
  name: string;
  email: string;
  prefs: ResolvedPrefs;
}

/** Everyone who can sign in, with their notification choices. Deactivated people are never included. */
export async function listNotifyTargets(): Promise<NotifyTarget[]> {
  const res = await db().from('ath_users').select(USER_SELECT).eq('active', true);
  return ((must(res, 'list notification targets') ?? []) as UserRow[]).map(r => ({
    id: r.id,
    name: decrypt(r.full_name_enc, USER_AAD.fullName),
    email: decrypt(r.email_enc, USER_AAD.email),
    prefs: getNotifyPrefs(r),
  }));
}

/** Ids of everyone who can currently sign in (used to address push notifications). */
export async function listActiveUserIds(): Promise<string[]> {
  const res = await db().from('ath_users').select('id').eq('active', true);
  return ((must(res, 'list active user ids') ?? []) as { id: string }[]).map(r => r.id);
}

export async function countActiveUsers(): Promise<number> {
  const res = await db().from('ath_users').select('id', { count: 'exact', head: true }).eq('active', true);
  if (res.error) throw new Error('Database error: count users');
  return res.count ?? 0;
}

export async function createUser(input: {
  username: string;
  fullName: string;
  email: string;
  passwordHash: string;
  mustChangePassword: boolean;
  loginNote?: string | null;
}): Promise<UserRow> {
  const username = normalizeUsername(input.username);
  const email = normalizeEmail(input.email);
  const res = await db()
    .from('ath_users')
    .insert({
      username_idx: blindIndex(username, 'username'),
      username_enc: encrypt(username, USER_AAD.username),
      full_name_enc: encrypt(input.fullName.trim(), USER_AAD.fullName),
      email_enc: encrypt(email, USER_AAD.email),
      email_idx: blindIndex(email, 'email'),
      password_hash: input.passwordHash,
      must_change_password: input.mustChangePassword,
      ...(input.loginNote ? { login_note_enc: encrypt(input.loginNote, USER_AAD.note) } : {}),
    })
    .select(USER_SELECT)
    .single();
  if (res.error) {
    if (res.error.code === '23505') throw new ApiError(409, 'That username or email is already in use');
    console.error('[db] create user:', res.error.message);
    throw new Error('Database error: create user');
  }
  return res.data as UserRow;
}

/** Changing the password or deactivating bumps session_version, which signs the person out everywhere. */
export async function setPassword(id: string, passwordHash: string, mustChangePassword: boolean, loginNote: string | null = null): Promise<UserRow> {
  const current = await findById(id);
  if (!current) throw new ApiError(404, 'User not found');
  const res = await db()
    .from('ath_users')
    .update({
      password_hash: passwordHash,
      must_change_password: mustChangePassword,
      session_version: current.session_version + 1,
      login_note_enc: loginNote ? encrypt(loginNote, USER_AAD.note) : null, // a new password replaces any old note
    })
    .eq('id', id)
    .select(USER_SELECT)
    .single();
  return must(res, 'set password') as UserRow;
}

export async function updateProfile(
  id: string,
  patch: { fullName?: string; email?: string; theme?: string; digestEnabled?: boolean; active?: boolean },
): Promise<UserRow> {
  const current = await findById(id);
  if (!current) throw new ApiError(404, 'User not found');
  const update: Record<string, unknown> = {};
  if (patch.fullName !== undefined) update.full_name_enc = encrypt(patch.fullName.trim(), USER_AAD.fullName);
  if (patch.email !== undefined) {
    const email = normalizeEmail(patch.email);
    update.email_enc = encrypt(email, USER_AAD.email);
    update.email_idx = blindIndex(email, 'email');
  }
  if (patch.theme !== undefined) update.theme = patch.theme;
  if (patch.digestEnabled !== undefined) update.digest_enabled = patch.digestEnabled;
  if (patch.active !== undefined) {
    update.active = patch.active;
    if (!patch.active) update.session_version = current.session_version + 1; // kick them out immediately
  }
  const res = await db().from('ath_users').update(update).eq('id', id).select(USER_SELECT).single();
  if (res.error) {
    if (res.error.code === '23505') throw new ApiError(409, 'That email is already in use');
    console.error('[db] update user:', res.error.message);
    throw new Error('Database error: update user');
  }
  return res.data as UserRow;
}

/** The note an admin left for this person, shown on their first-login "choose a password" screen. */
export async function getLoginNote(id: string): Promise<string | null> {
  const res = await db().from('ath_users').select('login_note_enc').eq('id', id).maybeSingle();
  const row = must(res, 'get login note') as { login_note_enc: string | null } | null;
  return row?.login_note_enc ? decrypt(row.login_note_enc, USER_AAD.note) : null;
}

export async function recordLogin(id: string): Promise<void> {
  await db().from('ath_users').update({ last_login_at: new Date().toISOString() }).eq('id', id);
}

export async function deleteUser(id: string): Promise<void> {
  const res = await db().from('ath_users').delete().eq('id', id);
  must(res, 'delete user');
}
