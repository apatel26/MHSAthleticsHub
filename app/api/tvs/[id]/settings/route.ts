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

// The full settings object is replaced each time. Unknown options are rejected.
export const PUT = api<{ id: string }>({ auth: 'user' }, async ({ req, params, user }) => {
  const id = parseId(params.id);
  const settings = await readJson(req, tvSettingsSchema);
  await saveTvSettings(id, settings);
  await audit({ id: user.id, username: user.username }, 'tv.settings', 'tv', id);
  return { settings };
});
