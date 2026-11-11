import { api, ApiError, readJson } from '@/lib/http';
import { deleteFolder, renameFolder } from '@/lib/presets';
import { audit } from '@/lib/audit';
import { folderInputSchema, idSchema } from '@/lib/schemas';

function parseId(raw: string): string {
  const id = idSchema.safeParse(raw);
  if (!id.success) throw new ApiError(404, 'Folder not found');
  return id.data;
}

export const PATCH = api<{ id: string }>({ auth: 'user' }, async ({ req, params, user }) => {
  const id = parseId(params.id);
  const { name } = await readJson(req, folderInputSchema);
  const folder = await renameFolder(id, name);
  await audit({ id: user.id, username: user.username }, 'preset.folder_rename', 'preset_folder', id);
  return { folder };
});

// Deleting a folder never deletes its presets: they simply stop being in a folder.
export const DELETE = api<{ id: string }>({ auth: 'user' }, async ({ params, user }) => {
  const id = parseId(params.id);
  const kept = await deleteFolder(id);
  await audit({ id: user.id, username: user.username }, 'preset.folder_delete', 'preset_folder', id, { presetsKept: kept });
  return { ok: true, presetsKept: kept };
});
