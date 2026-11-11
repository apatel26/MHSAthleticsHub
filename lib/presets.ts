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
  /** Missing until the database has been given the sort_order column; reads treat that as 0. */
  sort_order?: number | null;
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
  position: row.sort_order ?? 0,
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

/** True when the database has not been given the sort_order column yet (the one-line update in supabase/schema.sql). */
export function orderColumnMissing(error: Failure): boolean {
  if (!error) return false;
  if (error.code === '42703' || error.code === 'PGRST204') return true;
  return /sort_order/.test(error.message) && /does not exist|schema cache|could not find/i.test(error.message);
}

const ORDER_NOT_READY = 'Putting presets in order needs one small database update first. Run the sort_order line from supabase/schema.sql in Supabase, then reload this page.';

/** The place at the end of a folder's list, or null while the database has no sort_order column (then order stays A to Z). */
async function nextPosition(folderId: string | null): Promise<number | null> {
  const q = db().from('ath_presets').select('sort_order');
  const res = await (folderId === null ? q.is('folder_id', null) : q.eq('folder_id', folderId));
  if (res.error) return null;
  return ((res.data ?? []) as Array<{ sort_order: number | null }>).reduce((most, r) => Math.max(most, r.sort_order ?? 0), -1) + 1;
}

/** Saves a workout as a preset: everything but the date and the coaches in charge of each group. */
export async function createPresetFromSession(session: TeamSession, input: { name: string; folderId: string | null }, userId: string): Promise<Preset> {
  const count = await db().from('ath_presets').select('id', { count: 'exact', head: true });
  if (count.error) check({ data: null, error: count.error }, 'count presets');
  if ((count.count ?? 0) >= MAX_PRESETS) throw new ApiError(400, `You can have up to ${MAX_PRESETS} presets. Delete some you no longer use.`, 'TOO_MANY_PRESETS');

  const c = presetContent(session);
  const place = await nextPosition(input.folderId); // a new preset goes to the end of its folder's list
  const res = await db()
    .from('ath_presets')
    .insert({
      ...(place === null ? {} : { sort_order: place }),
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
  if (patch.folderId !== undefined) {
    cols.folder_id = patch.folderId;
    // Moved to another folder: it joins the end of that folder's list. (Saving the same folder again leaves its place alone.)
    const now = await getPreset(id);
    if (now && now.folderId !== patch.folderId) {
      const place = await nextPosition(patch.folderId);
      if (place !== null) cols.sort_order = place;
    }
  }
  const res = await db().from('ath_presets').update(cols).eq('id', id).select('*').maybeSingle();
  if (folderGone(res.error)) throw new ApiError(404, 'That folder no longer exists.', 'FOLDER_NOT_FOUND');
  const row = check(res, 'update preset') as PresetRow | null;
  if (!row) throw new ApiError(404, 'Preset not found');
  return toPreset(row);
}

/**
 * Puts these presets in this order inside one folder (folderId null = no folder). Anything that came from another folder is
 * moved in as well, so one call covers "reorder" and "drag into another folder at this spot".
 */
export async function reorderPresets(folderId: string | null, ids: string[]): Promise<{ ordered: boolean }> {
  const found = check(await db().from('ath_presets').select('id, folder_id').in('id', ids), 'find presets to reorder') as Array<{ id: string; folder_id: string | null }>;
  if (found.length !== ids.length) throw new ApiError(404, 'One of those presets was just deleted. The list has been refreshed.', 'PRESET_NOT_FOUND');
  const moving = found.filter(r => r.folder_id !== folderId).map(r => r.id);

  const BATCH = 25;
  for (let from = 0; from < ids.length; from += BATCH) {
    const results = await Promise.all(
      ids.slice(from, from + BATCH).map((id, i) => db().from('ath_presets').update({ folder_id: folderId, sort_order: from + i }).eq('id', id).select('id')),
    );
    for (const r of results) {
      if (orderColumnMissing(r.error)) return moveOnly(folderId, moving);
      if (folderGone(r.error)) throw new ApiError(404, 'That folder no longer exists.', 'FOLDER_NOT_FOUND');
      check(r, 'reorder presets');
    }
  }
  return { ordered: true };
}

/**
 * The database has no sort_order column yet (so nothing above was written). Moving presets between folders still works
 * without it; keeping a custom order inside a folder needs the column, so a pure reorder is answered with a clear 503.
 */
async function moveOnly(folderId: string | null, moving: string[]): Promise<{ ordered: boolean }> {
  if (moving.length === 0) throw new ApiError(503, ORDER_NOT_READY, 'ORDER_NOT_READY');
  const res = await db().from('ath_presets').update({ folder_id: folderId }).in('id', moving).select('id');
  if (folderGone(res.error)) throw new ApiError(404, 'That folder no longer exists.', 'FOLDER_NOT_FOUND');
  check(res, 'move presets');
  return { ordered: false };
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
