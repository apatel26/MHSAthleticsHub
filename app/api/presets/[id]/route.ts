import { api, ApiError, readJson } from '@/lib/http';
import { deletePreset, updatePreset } from '@/lib/presets';
import { audit } from '@/lib/audit';
import { idSchema, presetUpdateSchema } from '@/lib/schemas';

function parseId(raw: string): string {
  const id = idSchema.safeParse(raw);
  if (!id.success) throw new ApiError(404, 'Preset not found');
  return id.data;
}

// Rename a preset and/or move it into another folder (folderId null = no folder).
export const PATCH = api<{ id: string }>({ auth: 'user' }, async ({ req, params, user }) => {
  const id = parseId(params.id);
  const patch = await readJson(req, presetUpdateSchema);
  const preset = await updatePreset(id, patch);
  await audit({ id: user.id, username: user.username }, 'preset.update', 'preset', id, { renamed: patch.name !== undefined, moved: patch.folderId !== undefined });
  return { preset };
});

export const DELETE = api<{ id: string }>({ auth: 'user' }, async ({ params, user }) => {
  const id = parseId(params.id);
  await deletePreset(id);
  await audit({ id: user.id, username: user.username }, 'preset.delete', 'preset', id);
  return { ok: true };
});
