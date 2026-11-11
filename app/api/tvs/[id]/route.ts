import { z } from 'zod';
import { api, ApiError, readJson } from '@/lib/http';
import { deleteTv, getTv, renameTv } from '@/lib/tv';
import { audit } from '@/lib/audit';
import { notifyTv } from '@/lib/notify';
import { idSchema } from '@/lib/schemas';

const schema = z.object({ name: z.string().trim().min(1, 'Enter a name').max(60) }).strict();

function parseId(raw: string): string {
  const id = idSchema.safeParse(raw);
  if (!id.success) throw new ApiError(404, 'TV not found');
  return id.data;
}

export const PATCH = api<{ id: string }>({ auth: 'user' }, async ({ req, params, user }) => {
  const id = parseId(params.id);
  const { name } = await readJson(req, schema);
  await renameTv(id, name);
  await audit({ id: user.id, username: user.username }, 'tv.rename', 'tv', id);
  return { tv: await getTv(id) };
});

export const DELETE = api<{ id: string }>({ auth: 'user' }, async ({ params, user }) => {
  const id = parseId(params.id);
  const tv = await getTv(id); // its name, for the notice, before it is gone
  await deleteTv(id);
  await audit({ id: user.id, username: user.username }, 'tv.delete', 'tv', id);
  if (tv) notifyTv('removed', tv.name, user);
  return { ok: true };
});
