import 'server-only';
import { db, must } from '@/lib/db';
import { ApiError } from '@/lib/errors';
import { decrypt, decryptJson, decryptOpt, encrypt, encryptJson, encryptOpt } from '@/lib/crypto';
import type { PlanNode } from '@/lib/timer/engine';

// The summary type and function are shared with the browser, so they live in an isomorphic module.
export { summarize } from '@/lib/session-summary';
export type { ExerciseLine, SessionSummary } from '@/lib/session-summary';

const AAD = {
  team: 'ath_team_sessions.team',
  title: 'ath_team_sessions.title',
  notes: 'ath_team_sessions.notes',
  plan: 'ath_team_sessions.plan',
} as const;

interface Row {
  id: string;
  entry_date: string;
  start_time: string | null;
  team_enc: string;
  title_enc: string;
  notes_enc: string | null;
  plan_enc: string;
  created_at: string;
  updated_at: string;
}

const SELECT = 'id,entry_date,start_time,team_enc,title_enc,notes_enc,plan_enc,created_at,updated_at';

export interface TeamSession {
  id: string;
  date: string;
  /** "HH:MM" or null */
  startTime: string | null;
  team: string;
  title: string;
  notes: string;
  plan: PlanNode[];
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
  };
}

export async function createSession(input: SessionInput, userId: string): Promise<TeamSession> {
  const res = await db().from('ath_team_sessions').insert({ ...toColumns(input), created_by: userId }).select(SELECT).single();
  return toSession(must(res, 'create session') as Row);
}

export async function updateSession(id: string, input: SessionInput): Promise<TeamSession> {
  const res = await db().from('ath_team_sessions').update(toColumns(input)).eq('id', id).select(SELECT).maybeSingle();
  const row = must(res, 'update session') as Row | null;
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
    created.push(await createSession({ date: to, startTime: s.startTime, team: s.team, title: s.title, notes: s.notes, plan: s.plan }, userId));
  }
  return created;
}
