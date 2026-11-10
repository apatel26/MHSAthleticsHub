import 'server-only';
import { randomInt } from 'node:crypto';
import { db, must } from '@/lib/db';
import { ApiError } from '@/lib/errors';
import { blindIndex, decrypt, decryptJson, encrypt, encryptJson, randomToken, safeEqualHex, sha256Hex } from '@/lib/crypto';
import { applyCommand, expandPlan, IDLE_STATE, type Command, type TimerState } from '@/lib/timer/engine';
import type { ClientCommand } from '@/lib/timer/schema';
import { getSession } from '@/lib/team-sessions';
import { assertNotLimited, clearFailures, recordAttempt } from '@/lib/rate-limit';
import { DEFAULT_TV_SETTINGS, mergeSettings, type TvSettings } from '@/lib/tv-settings';

const AAD = { name: 'ath_tvs.name', state: 'ath_tvs.state' } as const;

/** A TV that has reported in within this window counts as online (it phones home about every 15s). */
export const ONLINE_WINDOW_MS = 15_000;
const HEARTBEAT_EVERY_MS = 5_000;
export const PIN_TTL_MS = 24 * 60 * 60 * 1000;
/** Chrome caps cookie lifetime at 400 days, so the cookie is refreshed on every heartbeat to never lapse. */
export const TV_COOKIE_MAX_AGE_SEC = 400 * 24 * 60 * 60;

export function tvCookieName(): string {
  return process.env.VERCEL_ENV === 'production' ? '__Host-ath_tv' : 'ath_tv';
}

export function tvCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/',
    maxAge: TV_COOKIE_MAX_AGE_SEC,
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface TvRow {
  id: string;
  name_enc: string;
  pair_pin_hash: string | null;
  pair_pin_expires_at: string | null;
  device_token_hash: string | null;
  paired_at: string | null;
  last_seen_at: string | null;
  state_enc: string | null;
  state_version: number;
  settings_enc: string | null;
  created_at: string;
}

const SELECT =
  'id,name_enc,pair_pin_hash,pair_pin_expires_at,device_token_hash,paired_at,last_seen_at,state_enc,state_version,settings_enc,created_at';

export interface TvInfo {
  id: string;
  name: string;
  paired: boolean;
  online: boolean;
  lastSeenAt: string | null;
  pairedAt: string | null;
  /** True while an unexpired pairing PIN exists (the PIN itself is never readable again). */
  pinActive: boolean;
  pinExpiresAt: string | null;
}

export function toInfo(row: TvRow, now = Date.now()): TvInfo {
  const seen = row.last_seen_at ? Date.parse(row.last_seen_at) : 0;
  const pinExpires = row.pair_pin_expires_at ? Date.parse(row.pair_pin_expires_at) : 0;
  return {
    id: row.id,
    name: decrypt(row.name_enc, AAD.name),
    paired: row.device_token_hash !== null,
    online: row.device_token_hash !== null && now - seen < ONLINE_WINDOW_MS,
    lastSeenAt: row.last_seen_at,
    pairedAt: row.paired_at,
    pinActive: row.pair_pin_hash !== null && pinExpires > now,
    pinExpiresAt: row.pair_pin_hash !== null && pinExpires > now ? row.pair_pin_expires_at : null,
  };
}

async function getRow(id: string): Promise<TvRow | null> {
  if (!UUID_RE.test(id)) return null;
  const res = await db().from('ath_tvs').select(SELECT).eq('id', id).maybeSingle();
  return must(res, 'get tv') as TvRow | null;
}

export async function getTv(id: string): Promise<TvInfo | null> {
  const row = await getRow(id);
  return row ? toInfo(row) : null;
}

export async function listTvs(): Promise<TvInfo[]> {
  const res = await db().from('ath_tvs').select(SELECT).order('created_at', { ascending: true });
  return ((must(res, 'list tvs') ?? []) as TvRow[]).map(r => toInfo(r));
}

function generatePin(): string {
  return String(randomInt(0, 100_000_000)).padStart(8, '0');
}

const pinHash = (pin: string) => blindIndex(pin, 'tvpin');

async function issuePin(id: string): Promise<string> {
  for (let i = 0; i < 5; i++) {
    const pin = generatePin();
    const hash = pinHash(pin);
    const taken = await db().from('ath_tvs').select('id', { count: 'exact', head: true }).eq('pair_pin_hash', hash);
    if ((taken.count ?? 0) > 0) continue;
    const res = await db()
      .from('ath_tvs')
      .update({ pair_pin_hash: hash, pair_pin_expires_at: new Date(Date.now() + PIN_TTL_MS).toISOString() })
      .eq('id', id)
      .select('id');
    if (!(must(res, 'set pin') as unknown[]).length) throw new ApiError(404, 'TV not found');
    return pin;
  }
  throw new Error('Could not generate a unique PIN');
}

export async function createTv(name: string, userId: string): Promise<{ tv: TvInfo; pin: string }> {
  const res = await db().from('ath_tvs').insert({ name_enc: encrypt(name.trim(), AAD.name), created_by: userId }).select(SELECT).single();
  const row = must(res, 'create tv') as TvRow;
  const pin = await issuePin(row.id);
  return { tv: toInfo((await getRow(row.id)) ?? row), pin };
}

export async function regeneratePin(id: string): Promise<string> {
  if (!(await getRow(id))) throw new ApiError(404, 'TV not found');
  return issuePin(id);
}

export async function renameTv(id: string, name: string): Promise<void> {
  const res = await db().from('ath_tvs').update({ name_enc: encrypt(name.trim(), AAD.name) }).eq('id', id).select('id');
  if (!(must(res, 'rename tv') as unknown[]).length) throw new ApiError(404, 'TV not found');
}

/** Disconnects the physical TV: its cookie stops working and it returns to the PIN screen. */
export async function unpairTv(id: string): Promise<void> {
  const res = await db()
    .from('ath_tvs')
    .update({ device_token_hash: null, paired_at: null, last_seen_at: null, state_enc: null, state_version: 0 })
    .eq('id', id)
    .select('id');
  if (!(must(res, 'unpair tv') as unknown[]).length) throw new ApiError(404, 'TV not found');
}

export async function deleteTv(id: string): Promise<void> {
  const res = await db().from('ath_tvs').delete().eq('id', id).select('id');
  if (!(must(res, 'delete tv') as unknown[]).length) throw new ApiError(404, 'TV not found');
}

/** Exchange a pairing PIN for a device credential. Rate-limited per IP and globally. */
export async function pairWithPin(rawPin: string, ip: string): Promise<{ tvId: string; token: string }> {
  await assertNotLimited('pair_ip', ip, 10, 15);
  await assertNotLimited('pair_all', 'all', 60, 60);
  const pin = rawPin.replace(/\D/g, '');
  const fail = async (): Promise<never> => {
    await recordAttempt('pair_ip', ip, false);
    await recordAttempt('pair_all', 'all', false);
    throw new ApiError(401, 'That PIN is not valid or has expired.');
  };
  if (pin.length !== 8) return fail();
  const hash = pinHash(pin);
  const found = await db().from('ath_tvs').select(SELECT).eq('pair_pin_hash', hash).gt('pair_pin_expires_at', new Date().toISOString()).maybeSingle();
  const row = must(found, 'find tv by pin') as TvRow | null;
  if (!row) return fail();

  const token = randomToken(32);
  // Consume the PIN atomically: only one request can win this update.
  const upd = await db()
    .from('ath_tvs')
    .update({
      device_token_hash: sha256Hex(token),
      paired_at: new Date().toISOString(),
      last_seen_at: new Date().toISOString(),
      pair_pin_hash: null,
      pair_pin_expires_at: null,
    })
    .eq('id', row.id)
    .eq('pair_pin_hash', hash)
    .select('id');
  if (!(must(upd, 'pair tv') as unknown[]).length) return fail();
  await clearFailures('pair_ip', ip);
  return { tvId: row.id, token };
}

/** Resolve the TV that owns a device cookie (`<tvId>.<token>`), or null. */
export async function authenticateDevice(cookieValue: string | undefined | null): Promise<TvRow | null> {
  if (!cookieValue || cookieValue.length > 200) return null;
  const dot = cookieValue.indexOf('.');
  if (dot < 1) return null;
  const id = cookieValue.slice(0, dot);
  const token = cookieValue.slice(dot + 1);
  if (!token || !UUID_RE.test(id)) return null;
  const row = await getRow(id);
  if (!row || !row.device_token_hash) return null;
  return safeEqualHex(sha256Hex(token), row.device_token_hash) ? row : null;
}

const SETTINGS_AAD = 'ath_tvs.settings';

/** Display settings for a TV. A damaged value must never take a TV offline, so it falls back to the defaults. */
export function getTvSettings(row: TvRow): TvSettings {
  if (!row.settings_enc) return DEFAULT_TV_SETTINGS;
  try {
    return mergeSettings(decryptJson(row.settings_enc, SETTINGS_AAD));
  } catch (e) {
    console.error('[tv] could not read settings for tv', row.id, e instanceof Error ? e.message : e);
    return DEFAULT_TV_SETTINGS;
  }
}

export async function getTvSettingsById(id: string): Promise<TvSettings | null> {
  const row = await getRow(id);
  return row ? getTvSettings(row) : null;
}

export async function saveTvSettings(id: string, settings: TvSettings): Promise<void> {
  const res = await db().from('ath_tvs').update({ settings_enc: encryptJson(settings, SETTINGS_AAD) }).eq('id', id).select('id');
  if (!(must(res, 'save tv settings') as unknown[]).length) throw new ApiError(404, 'TV not found');
}

export function deviceCookieValue(tvId: string, token: string): string {
  return `${tvId}.${token}`;
}

export function readState(row: TvRow): TimerState {
  return row.state_enc ? decryptJson<TimerState>(row.state_enc, AAD.state) : IDLE_STATE;
}

export function rowInfo(row: TvRow): { id: string; name: string } {
  return { id: row.id, name: decrypt(row.name_enc, AAD.name) };
}

/** Record that the TV is alive. Returns true when a write happened (callers then refresh the cookie). */
export async function heartbeat(row: TvRow): Promise<boolean> {
  const seen = row.last_seen_at ? Date.parse(row.last_seen_at) : 0;
  if (Date.now() - seen < HEARTBEAT_EVERY_MS) return false;
  await db().from('ath_tvs').update({ last_seen_at: new Date().toISOString() }).eq('id', row.id);
  return true;
}

export async function getTvState(id: string): Promise<{ row: TvRow; state: TimerState } | null> {
  const row = await getRow(id);
  return row ? { row, state: readState(row) } : null;
}

/**
 * Apply a command to a TV's timer. Uses optimistic concurrency (state_version) and retries, so two
 * coaches tapping at once can never overwrite each other with stale state.
 */
export async function sendCommand(tvId: string, cmd: ClientCommand): Promise<TimerState> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const row = await getRow(tvId);
    if (!row) throw new ApiError(404, 'TV not found');
    const state = readState(row);

    let engineCmd: Command;
    if (cmd.type === 'start') {
      const session = await getSession(cmd.sessionId);
      if (!session) throw new ApiError(404, 'That workout no longer exists');
      engineCmd = { type: 'start', sessionId: session.id, title: session.title, team: session.team, steps: expandPlan(session.plan) };
    } else if (cmd.type === 'add') {
      engineCmd = { type: 'add', seconds: cmd.seconds };
    } else {
      engineCmd = { type: cmd.type };
    }

    const next = applyCommand(state, engineCmd, Date.now());
    if (next === state) return state; // nothing to change (e.g. pause while already paused)

    const res = await db()
      .from('ath_tvs')
      .update({ state_enc: encryptJson(next, AAD.state), state_version: row.state_version + 1 })
      .eq('id', tvId)
      .eq('state_version', row.state_version)
      .select('id');
    if (res.error) {
      console.error('[db] send command:', res.error.message);
      throw new Error('Database error: send command');
    }
    if (res.data && res.data.length === 1) return next;
  }
  throw new ApiError(409, 'The timer is busy. Please try again.');
}
