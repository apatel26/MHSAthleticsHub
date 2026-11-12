import 'server-only';
import { db, must } from '@/lib/db';
import { ApiError } from '@/lib/errors';
import { decrypt, decryptJson, encrypt, encryptJson } from '@/lib/crypto';
import { MAX_GROUP_PRESETS, collapseName, findByName, sortGroupPresets, type GroupPreset } from '@/lib/group-preset-model';
import type { SessionGroup } from '@/lib/session-summary';

// Coach presets ("Coaches on Site"): saved sets of groups and the coaches in charge of each. The name and the groups are
// encrypted like everything else a person types, each under its own key context (table and column).

const AAD = {
  name: 'ath_group_presets.name',
  groups: 'ath_group_presets.groups',
} as const;

interface Row {
  id: string;
  name_enc: string;
  groups_enc: string;
  created_at: string;
  updated_at: string;
}

type Failure = { code?: string; message: string } | null;

/** True when the database has not been given the coach preset table yet (supabase/schema.sql was not run on it). */
export function groupPresetTableMissing(error: Failure): boolean {
  if (!error) return false;
  if (error.code === '42P01' || error.code === 'PGRST205') return true;
  return /ath_group_presets/.test(error.message) && /does not exist|schema cache|could not find/i.test(error.message);
}

/** Like `must`, but a missing table becomes a clear, readable error instead of a crash. */
function check<T>(res: { data: T | null; error: Failure }, what: string): T {
  if (groupPresetTableMissing(res.error)) {
    console.error('[group-presets] the database has no ath_group_presets table yet. Run supabase/schema.sql in Supabase.');
    throw new ApiError(503, 'Saving coach presets needs a database update first. Run the coach presets part of supabase/schema.sql in Supabase, then reload this page.', 'GROUP_PRESETS_NOT_READY');
  }
  return must(res, what);
}

const toPreset = (row: Row): GroupPreset => ({
  id: row.id,
  name: decrypt(row.name_enc, AAD.name),
  groups: decryptJson<SessionGroup[]>(row.groups_enc, AAD.groups),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export async function listGroupPresets(): Promise<GroupPreset[]> {
  const res = await db().from('ath_group_presets').select('*').order('created_at', { ascending: true });
  return sortGroupPresets(((check(res, 'list group presets') ?? []) as Row[]).map(toPreset));
}

const taken = () => new ApiError(409, 'There is already a coach preset with that name. Choose another name, or replace the old one.', 'GROUP_PRESET_EXISTS');

export async function createGroupPreset(input: { name: string; groups: SessionGroup[] }, userId: string): Promise<GroupPreset> {
  const name = collapseName(input.name);
  const existing = await listGroupPresets();
  if (existing.length >= MAX_GROUP_PRESETS) throw new ApiError(400, `You can have up to ${MAX_GROUP_PRESETS} coach presets. Delete some you no longer use.`, 'TOO_MANY_GROUP_PRESETS');
  if (findByName(existing, name)) throw taken();
  const res = await db()
    .from('ath_group_presets')
    .insert({ name_enc: encrypt(name, AAD.name), groups_enc: encryptJson(input.groups, AAD.groups), created_by: userId })
    .select('*')
    .single();
  return toPreset(check(res, 'create group preset') as Row);
}

/** Renames a preset and/or replaces its groups with new ones. */
export async function updateGroupPreset(id: string, patch: { name?: string; groups?: SessionGroup[] }): Promise<GroupPreset> {
  const cols: Record<string, unknown> = {};
  if (patch.name !== undefined) {
    const name = collapseName(patch.name);
    if (findByName(await listGroupPresets(), name, id)) throw taken();
    cols.name_enc = encrypt(name, AAD.name);
  }
  if (patch.groups !== undefined) cols.groups_enc = encryptJson(patch.groups, AAD.groups);
  const res = await db().from('ath_group_presets').update(cols).eq('id', id).select('*').maybeSingle();
  const row = check(res, 'update group preset') as Row | null;
  if (!row) throw new ApiError(404, 'That coach preset no longer exists.', 'GROUP_PRESET_NOT_FOUND');
  return toPreset(row);
}

export async function deleteGroupPreset(id: string): Promise<void> {
  const res = await db().from('ath_group_presets').delete().eq('id', id).select('id');
  const rows = check(res, 'delete group preset') as { id: string }[];
  if (!rows.length) throw new ApiError(404, 'That coach preset no longer exists.', 'GROUP_PRESET_NOT_FOUND');
}
