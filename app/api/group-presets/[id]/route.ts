import { api, ApiError, readJson } from '@/lib/http';
import { deleteGroupPreset, updateGroupPreset } from '@/lib/group-presets';
import { audit } from '@/lib/audit';
import { groupPresetUpdateSchema, idSchema } from '@/lib/schemas';

function parseId(raw: string): string {
  const id = idSchema.safeParse(raw);
  if (!id.success) throw new ApiError(404, 'That coach preset no longer exists.', 'GROUP_PRESET_NOT_FOUND');
  return id.data;
}

// Rename a coach preset and/or replace its groups with new ones ("Replace preset").
export const PATCH = api<{ id: string }>({ auth: 'user' }, async ({ req, params, user }) => {
  const id = parseId(params.id);
  const patch = await readJson(req, groupPresetUpdateSchema);
  const preset = await updateGroupPreset(id, patch);
  await audit({ id: user.id, username: user.username }, 'group_preset.update', 'group_preset', id, { renamed: patch.name !== undefined, replaced: patch.groups !== undefined });
  return { preset };
});

export const DELETE = api<{ id: string }>({ auth: 'user' }, async ({ params, user }) => {
  const id = parseId(params.id);
  await deleteGroupPreset(id);
  await audit({ id: user.id, username: user.username }, 'group_preset.delete', 'group_preset', id);
  return { ok: true };
});
