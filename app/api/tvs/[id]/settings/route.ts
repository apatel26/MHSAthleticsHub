import { z } from 'zod';
import { api, ApiError, readJson } from '@/lib/http';
import { getTvSettingsById, saveTvSettings } from '@/lib/tv';
import { tvSettingsSchema } from '@/lib/tv-settings';
import { audit } from '@/lib/audit';
import { idSchema } from '@/lib/schemas';

function parseId(raw: string): string {
  const id = idSchema.safeParse(raw);
  if (!id.success) throw new ApiError(404, 'TV not found');
  return id.data;
}

export const GET = api<{ id: string }>({ auth: 'user' }, async ({ params }) => {
  const settings = await getTvSettingsById(parseId(params.id));
  if (!settings) throw new ApiError(404, 'TV not found');
  return { settings };
});

// Quick volume change from the phone remote: changes only the volume, so it can never overwrite other options.
const volumeSchema = z.object({ volume: z.number().int().min(0).max(100) }).strict();

export const PATCH = api<{ id: string }>({ auth: 'user' }, async ({ req, params, user }) => {
  const id = parseId(params.id);
  const { volume } = await readJson(req, volumeSchema);
  const current = await getTvSettingsById(id);
  if (!current) throw new ApiError(404, 'TV not found');
  const settings = { ...current, sound: { ...current.sound, volume } };
  await saveTvSettings(id, settings);
  await audit({ id: user.id, username: user.username }, 'tv.volume', 'tv', id, { volume });
  return { settings };
});

// The full settings object is replaced each time. Unknown options are rejected.
export const PUT = api<{ id: string }>({ auth: 'user' }, async ({ req, params, user }) => {
  const id = parseId(params.id);
  const settings = await readJson(req, tvSettingsSchema);
  await saveTvSettings(id, settings);
  await audit({ id: user.id, username: user.username }, 'tv.settings', 'tv', id);
  return { settings };
});
