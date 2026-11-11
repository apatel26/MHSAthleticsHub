import 'server-only';
import { db, must } from '@/lib/db';
import { ApiError } from '@/lib/errors';
import { decrypt, decryptJson, decryptOpt, encrypt, encryptJson, encryptOpt } from '@/lib/crypto';
import { MAX_FOLDERS, MAX_PRESETS, duplicateDates, presetContent, sessionsFromPreset, type ApplyOverrides, type Preset, type PresetFolder } from '@/lib/preset-model';
import { createSession, listRange, type TeamSession } from '@/lib/team-sessions';
import type { PlanNode } from '@/lib/timer/engine';
import type { SessionGroup } from '@/lib/session-summary';

// Presets: saved workouts without a date, kept in folders. Everything a person typed is encrypted, like the rest.
// The same column name never decrypts under another one's key (the table and column go into the encryption as well).

const AAD = {
  name: 'ath_presets.name',
  team: 'ath_presets.team',
  title: 'ath_presets.title',
  notes: 'ath_presets.notes',
  plan: 'ath_presets.plan',
  groups: 'ath_presets.groups',
  folder: 'ath_preset_folders.name',
} as const;

interface PresetRow {
  id: string;
  folder_id: string | null;
  name_enc: string;
  start_time: string | null;
  team_enc: string;
  title_enc: string;
  notes_enc: string | null;
  plan_enc: string;
  groups_enc: string | null;
  created_at: string;
  updated_at: string;
}

interface FolderRow {
  id: string;
  name_enc: string;
}

type Failure = { code?: string; message: string } | null;

/** True when the database has not been given the preset tables yet (supabase/schema.sql was not run on it). */
export function tablesMissing(error: Failure): boolean {
  if (!error) return false;
  if (error.code === '42P01' || error.code === 'PGRST205') return true;
  return /ath_presets|ath_preset_folders/.test(error.message) && /does not exist|schema cache/i.test(error.message);
}

/** Like `must`, but a missing table becomes a clear, readable error instead of a crash. */
function check<T>(res: { data: T | null; error: Failure }, what: string): T {
  if (tablesMissing(res.error)) {
    console.error('[presets] the database has no preset tables yet. Run supabase/schema.sql in Supabase.');
    throw new ApiError(503, 'Presets need a database update first. Run supabase/schema.sql in Supabase, then reload this page.', 'PRESETS_NOT_READY');
  }
  return must(res, what);
}

const toPreset = (row: PresetRow): Preset => ({
  id: row.id,
  folderId: row.folder_id,
  name: decrypt(row.name_enc, AAD.name),
  startTime: row.start_time ? row.start_time.slice(0, 5) : null,
  team: decrypt(row.team_enc, AAD.team),
  title: decrypt(row.title_enc, AAD.title),
  notes: decryptOpt(row.notes_enc, AAD.notes) ?? '',
  plan: decryptJson<PlanNode[]>(row.plan_enc, AAD.plan),
  groups: row.groups_enc ? decryptJson<SessionGroup[]>(row.groups_enc, AAD.groups) : [],
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const toFolder = (row: FolderRow): PresetFolder => ({ id: row.id, name: decrypt(row.name_enc, AAD.folder) });

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();

// ── Folders ───────────────────────────────────────────────────────────────

export async function listFolders(): Promise<PresetFolder[]> {
  const res = await db().from('ath_preset_folders').select('id, name_enc').order('created_at', { ascending: true });
  return ((check(res, 'list preset folders') ?? []) as FolderRow[]).map(toFolder);
}

async function assertFolderNameFree(name: string, exceptId?: string): Promise<void> {
  const taken = (await listFolders()).some(f => f.id !== exceptId && collapse(f.name).toLowerCase() === collapse(name).toLowerCase());
  if (taken) throw new ApiError(409, 'There is already a folder with that name.', 'FOLDER_EXISTS');
}

export async function createFolder(name: string, userId: string): Promise<PresetFolder> {
  const clean = collapse(name);
  const existing = await listFolders();
  if (existing.length >= MAX_FOLDERS) throw new ApiError(400, `You can have up to ${MAX_FOLDERS} folders.`, 'TOO_MANY_FOLDERS');
  if (existing.some(f => collapse(f.name).toLowerCase() === clean.toLowerCase())) throw new ApiError(409, 'There is already a folder with that name.', 'FOLDER_EXISTS');
  const res = await db().from('ath_preset_folders').insert({ name_enc: encrypt(clean, AAD.folder), created_by: userId }).select('id, name_enc').single();
  return toFolder(check(res, 'create preset folder') as FolderRow);
}

export async function renameFolder(id: string, name: string): Promise<PresetFolder> {
  const clean = collapse(name);
  await assertFolderNameFree(clean, id);
  const res = await db().from('ath_preset_folders').update({ name_enc: encrypt(clean, AAD.folder) }).eq('id', id).select('id, name_enc').maybeSingle();
  const row = check(res, 'rename preset folder') as FolderRow | null;
  if (!row) throw new ApiError(404, 'Folder not found');
  return toFolder(row);
}

/** Deletes the folder only. Its presets are kept and become "no folder". Returns how many were kept. */
export async function deleteFolder(id: string): Promise<number> {
  const kept = await db().from('ath_presets').select('id', { count: 'exact', head: true }).eq('folder_id', id);
  if (kept.error) check({ data: null, error: kept.error }, 'count presets in folder');
  const res = await db().from('ath_preset_folders').delete().eq('id', id).select('id');
  const rows = check(res, 'delete preset folder') as { id: string }[];
  if (!rows.length) throw new ApiError(404, 'Folder not found');
  return kept.count ?? 0;
}

// ── Presets ───────────────────────────────────────────────────────────────

export async function listPresets(): Promise<Preset[]> {
  const res = await db().from('ath_presets').select('*').order('created_at', { ascending: true });
  return ((check(res, 'list presets') ?? []) as PresetRow[]).map(toPreset);
}

export async function getPreset(id: string): Promise<Preset | null> {
  const res = await db().from('ath_presets').select('*').eq('id', id).maybeSingle();
  const row = check(res, 'get preset') as PresetRow | null;
  return row ? toPreset(row) : null;
}

/** A foreign-key failure means the folder was deleted a moment ago (or never existed). */
function folderGone(error: Failure): boolean {
  return !!error && error.code === '23503';
}

/** Saves a workout as a preset: everything but the date and the coaches in charge of each group. */
export async function createPresetFromSession(session: TeamSession, input: { name: string; folderId: string | null }, userId: string): Promise<Preset> {
  const count = await db().from('ath_presets').select('id', { count: 'exact', head: true });
  if (count.error) check({ data: null, error: count.error }, 'count presets');
  if ((count.count ?? 0) >= MAX_PRESETS) throw new ApiError(400, `You can have up to ${MAX_PRESETS} presets. Delete some you no longer use.`, 'TOO_MANY_PRESETS');

  const c = presetContent(session);
  const res = await db()
    .from('ath_presets')
    .insert({
      folder_id: input.folderId,
      name_enc: encrypt(collapse(input.name), AAD.name),
      start_time: c.startTime,
      team_enc: encrypt(c.team.trim(), AAD.team),
      title_enc: encrypt(c.title.trim(), AAD.title),
      notes_enc: encryptOpt(c.notes.trim(), AAD.notes),
      plan_enc: encryptJson(c.plan, AAD.plan),
      groups_enc: c.groups.length ? encryptJson(c.groups, AAD.groups) : null,
      created_by: userId,
    })
    .select('*')
    .single();
  if (folderGone(res.error)) throw new ApiError(404, 'That folder no longer exists.', 'FOLDER_NOT_FOUND');
  return toPreset(check(res, 'create preset') as PresetRow);
}

/** Renames a preset and/or moves it to another folder (null = out of any folder). */
export async function updatePreset(id: string, patch: { name?: string; folderId?: string | null }): Promise<Preset> {
  const cols: Record<string, unknown> = {};
  if (patch.name !== undefined) cols.name_enc = encrypt(collapse(patch.name), AAD.name);
  if (patch.folderId !== undefined) cols.folder_id = patch.folderId;
  const res = await db().from('ath_presets').update(cols).eq('id', id).select('*').maybeSingle();
  if (folderGone(res.error)) throw new ApiError(404, 'That folder no longer exists.', 'FOLDER_NOT_FOUND');
  const row = check(res, 'update preset') as PresetRow | null;
  if (!row) throw new ApiError(404, 'Preset not found');
  return toPreset(row);
}

export async function deletePreset(id: string): Promise<void> {
  const res = await db().from('ath_presets').delete().eq('id', id).select('id');
  const rows = check(res, 'delete preset') as { id: string }[];
  if (!rows.length) throw new ApiError(404, 'Preset not found');
}

/**
 * Turns a preset into a real workout on each chosen day. A day that already holds the same team's workout with the same
 * title is skipped (and reported), so pressing Apply twice never double-books it.
 */
export async function applyPreset(preset: Preset, dates: string[], over: ApplyOverrides, userId: string): Promise<{ created: TeamSession[]; skipped: string[] }> {
  const inputs = sessionsFromPreset(preset, dates, over);
  if (inputs.length === 0) return { created: [], skipped: [] };
  const existing = await listRange(inputs[0].date, inputs[inputs.length - 1].date);
  const skip = duplicateDates(existing, { team: inputs[0].team, title: inputs[0].title }, inputs.map(i => i.date));
  const created: TeamSession[] = [];
  for (const input of inputs) {
    if (!skip.has(input.date)) created.push(await createSession(input, userId));
  }
  return { created, skipped: [...skip].sort() };
}
