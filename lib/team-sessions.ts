import 'server-only';
import { db, must } from '@/lib/db';
import { ApiError } from '@/lib/errors';
import { decrypt, decryptJson, decryptOpt, encrypt, encryptJson, encryptOpt } from '@/lib/crypto';
import type { PlanNode } from '@/lib/timer/engine';
import type { SessionGroup } from '@/lib/session-summary';

// The summary type and function are shared with the browser, so they live in an isomorphic module.
export { summarize } from '@/lib/session-summary';
export type { ExerciseLine, SessionGroup, SessionSummary } from '@/lib/session-summary';

const AAD = {
  team: 'ath_team_sessions.team',
  title: 'ath_team_sessions.title',
  notes: 'ath_team_sessions.notes',
  plan: 'ath_team_sessions.plan',
  groups: 'ath_team_sessions.groups',
} as const;

interface Row {
  id: string;
  entry_date: string;
  start_time: string | null;
  team_enc: string;
  title_enc: string;
  notes_enc: string | null;
  plan_enc: string;
  /** Encrypted groups and their coaches. Undefined/null when there are none (or the database has not been upgraded yet). */
  groups_enc?: string | null;
  created_at: string;
  updated_at: string;
}

// Every column that exists, so a database that has not yet been given groups_enc keeps working (it just shows no groups).
const SELECT = '*';

export interface TeamSession {
  id: string;
  date: string;
  /** "HH:MM" or null */
  startTime: string | null;
  team: string;
  title: string;
  notes: string;
  plan: PlanNode[];
  /** Groups of athletes and the coaches in charge of each. Empty when the workout has none. */
  groups: SessionGroup[];
  createdAt: string;
  updatedAt: string;
}

export interface SessionInput {
  date: string;
  startTime: string | null;
  team: string;
  title: string;
  notes: string;
  plan: PlanNode[];
  groups: SessionGroup[];
}

function toSession(row: Row): TeamSession {
  return {
    id: row.id,
    date: row.entry_date,
    startTime: row.start_time ? row.start_time.slice(0, 5) : null,
    team: decrypt(row.team_enc, AAD.team),
    title: decrypt(row.title_enc, AAD.title),
    notes: decryptOpt(row.notes_enc, AAD.notes) ?? '',
    plan: decryptJson<PlanNode[]>(row.plan_enc, AAD.plan),
    groups: row.groups_enc ? decryptJson<SessionGroup[]>(row.groups_enc, AAD.groups) : [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function sortSessions<T extends { startTime: string | null; team: string; date?: string }>(list: T[]): T[] {
  return [...list].sort((a, b) => {
    if ((a.date ?? '') !== (b.date ?? '')) return (a.date ?? '').localeCompare(b.date ?? '');
    if (a.startTime && b.startTime && a.startTime !== b.startTime) return a.startTime.localeCompare(b.startTime);
    if (a.startTime && !b.startTime) return -1;
    if (!a.startTime && b.startTime) return 1;
    return a.team.localeCompare(b.team);
  });
}

export async function listForDate(date: string): Promise<TeamSession[]> {
  const res = await db().from('ath_team_sessions').select(SELECT).eq('entry_date', date);
  return sortSessions(((must(res, 'list sessions') ?? []) as Row[]).map(toSession));
}

export async function listRange(from: string, to: string): Promise<TeamSession[]> {
  const res = await db().from('ath_team_sessions').select(SELECT).gte('entry_date', from).lte('entry_date', to);
  return sortSessions(((must(res, 'list sessions range') ?? []) as Row[]).map(toSession));
}

export async function getSession(id: string): Promise<TeamSession | null> {
  const res = await db().from('ath_team_sessions').select(SELECT).eq('id', id).maybeSingle();
  const row = must(res, 'get session') as Row | null;
  return row ? toSession(row) : null;
}

function toColumns(input: SessionInput) {
  return {
    entry_date: input.date,
    start_time: input.startTime,
    team_enc: encrypt(input.team.trim(), AAD.team),
    title_enc: encrypt(input.title.trim(), AAD.title),
    notes_enc: encryptOpt(input.notes.trim(), AAD.notes),
    plan_enc: encryptJson(input.plan, AAD.plan),
    groups_enc: input.groups.length ? encryptJson(input.groups, AAD.groups) : null,
  };
}

/**
 * A database that has not yet been given the groups column rejects it by name. Saving a workout is core work and must
 * never stop because of a missed upgrade step, so in that case the workout is saved without its groups (and the log says
 * to run supabase/schema.sql).
 */
function lacksGroupsColumn(error: { code?: string; message?: string } | null): boolean {
  return !!error && (error.code === 'PGRST204' || error.code === '42703') && (error.message ?? '').includes('groups_enc');
}

function withoutGroups(cols: Record<string, unknown>): Record<string, unknown> {
  const rest = { ...cols };
  delete rest.groups_enc;
  console.error('[sessions] the database has no groups_enc column yet: saving without groups. Run supabase/schema.sql.');
  return rest;
}

/** The columns for saving a workout while leaving its groups exactly as they are stored. */
function columnsKeepingGroups(input: Omit<SessionInput, 'groups'>): Record<string, unknown> {
  const { groups_enc, ...rest } = toColumns({ ...input, groups: [] });
  void groups_enc; // deliberately not written: the stored groups stay as they are
  return rest;
}

/** Editing a workout: `groups` left out means "keep the groups it has" (they are changed with Coaches on Site). */
export type SessionUpdate = Omit<SessionInput, 'groups'> & { groups?: SessionGroup[] };

export async function createSession(input: SessionInput, userId: string): Promise<TeamSession> {
  const cols = toColumns(input);
  let res = await db().from('ath_team_sessions').insert({ ...cols, created_by: userId }).select(SELECT).single();
  if (lacksGroupsColumn(res.error)) res = await db().from('ath_team_sessions').insert({ ...withoutGroups(cols), created_by: userId }).select(SELECT).single();
  return toSession(must(res, 'create session') as Row);
}

export async function updateSession(id: string, input: SessionUpdate): Promise<TeamSession> {
  const { groups, ...rest } = input;
  const cols: Record<string, unknown> = groups === undefined ? columnsKeepingGroups(rest) : toColumns({ ...rest, groups });
  let res = await db().from('ath_team_sessions').update(cols).eq('id', id).select(SELECT).maybeSingle();
  if (lacksGroupsColumn(res.error)) res = await db().from('ath_team_sessions').update(withoutGroups(cols)).eq('id', id).select(SELECT).maybeSingle();
  const row = must(res, 'update session') as Row | null;
  if (!row) throw new ApiError(404, 'Session not found');
  return toSession(row);
}

/**
 * Replaces only the groups of a workout (the "Coaches on Site" button). Saving a whole workout quietly saves without groups
 * on a database that has no groups column yet; here the groups are the whole point, so that case is a clear error instead.
 */
export async function setSessionGroups(id: string, groups: SessionGroup[]): Promise<TeamSession> {
  const cols = { groups_enc: groups.length ? encryptJson(groups, AAD.groups) : null };
  const res = await db().from('ath_team_sessions').update(cols).eq('id', id).select(SELECT).maybeSingle();
  if (lacksGroupsColumn(res.error)) {
    console.error('[sessions] the database has no groups_enc column yet. Run supabase/schema.sql.');
    throw new ApiError(503, 'Coaches on Site needs a database update first. Run supabase/schema.sql in Supabase, then reload this page.', 'GROUPS_NOT_READY');
  }
  const row = must(res, 'set session groups') as Row | null;
  if (!row) throw new ApiError(404, 'Session not found');
  return toSession(row);
}

export async function deleteSession(id: string): Promise<void> {
  const res = await db().from('ath_team_sessions').delete().eq('id', id).select('id');
  const rows = must(res, 'delete session') as { id: string }[];
  if (!rows.length) throw new ApiError(404, 'Session not found');
}

/** Copy every session from one day onto another (e.g. "same as last Monday"). Returns the new sessions. */
export async function copyDate(from: string, to: string, userId: string): Promise<TeamSession[]> {
  const source = await listForDate(from);
  const created: TeamSession[] = [];
  for (const s of source) {
    created.push(await createSession({ date: to, startTime: s.startTime, team: s.team, title: s.title, notes: s.notes, plan: s.plan, groups: s.groups }, userId));
  }
  return created;
}
