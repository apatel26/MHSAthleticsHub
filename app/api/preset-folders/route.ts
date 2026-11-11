import { api, readJson } from '@/lib/http';
import { createFolder } from '@/lib/presets';
import { audit } from '@/lib/audit';
import { folderInputSchema } from '@/lib/schemas';

export const POST = api({ auth: 'user' }, async ({ req, user }) => {
  const { name } = await readJson(req, folderInputSchema);
  const folder = await createFolder(name, user.id);
  await audit({ id: user.id, username: user.username }, 'preset.folder_create', 'preset_folder', folder.id);
  return { folder };
});
