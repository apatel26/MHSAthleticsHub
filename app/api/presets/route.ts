import { api, ApiError, readJson } from '@/lib/http';
import { createPresetFromSession, listFolders, listPresets } from '@/lib/presets';
import { getSession } from '@/lib/team-sessions';
import { audit } from '@/lib/audit';
import { presetCreateSchema } from '@/lib/schemas';

// Everything the Presets panel on the Schedule page shows: the folders and the presets.
export const GET = api({ auth: 'user' }, async () => {
  const [folders, presets] = await Promise.all([listFolders(), listPresets()]);
  return { folders, presets };
});

// "Save as preset" on a workout. The workout is read here, from the database, never taken from the request.
export const POST = api({ auth: 'user' }, async ({ req, user }) => {
  const input = await readJson(req, presetCreateSchema);
  const session = await getSession(input.fromSessionId);
  if (!session) throw new ApiError(404, 'That workout no longer exists.');
  const preset = await createPresetFromSession(session, input, user.id);
  await audit({ id: user.id, username: user.username }, 'preset.create', 'preset', preset.id, { folder: input.folderId !== null });
  return { preset };
});
