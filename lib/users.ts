import 'server-only';
import { db, must } from '@/lib/db';
import { ApiError } from '@/lib/errors';
import { blindIndex, decrypt, encrypt } from '@/lib/crypto';

export const USER_AAD = {
  username: 'ath_users.username',
  fullName: 'ath_users.full_name',
  email: 'ath_users.email',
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

const USER_SELECT =
  'id,username_idx,username_enc,full_name_enc,email_enc,email_idx,password_hash,must_change_password,active,theme,digest_enabled,session_version,last_login_at,created_at,updated_at';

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
export async function setPassword(id: string, passwordHash: string, mustChangePassword: boolean): Promise<UserRow> {
  const current = await findById(id);
  if (!current) throw new ApiError(404, 'User not found');
  const res = await db()
    .from('ath_users')
    .update({ password_hash: passwordHash, must_change_password: mustChangePassword, session_version: current.session_version + 1 })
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

export async function recordLogin(id: string): Promise<void> {
  await db().from('ath_users').update({ last_login_at: new Date().toISOString() }).eq('id', id);
}

export async function deleteUser(id: string): Promise<void> {
  const res = await db().from('ath_users').delete().eq('id', id);
  must(res, 'delete user');
}
