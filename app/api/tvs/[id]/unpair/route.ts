import { api, ApiError } from '@/lib/http';
import { getTv, unpairTv } from '@/lib/tv';
import { notifyTv } from '@/lib/notify';
import { audit } from '@/lib/audit';
import { idSchema } from '@/lib/schemas';

// Disconnects the physical TV; it goes back to asking for a pairing PIN.
export const POST = api<{ id: string }>({ auth: 'user' }, async ({ params, user }) => {
  const id = idSchema.safeParse(params.id);
  if (!id.success) throw new ApiError(404, 'TV not found');
  const tv = await getTv(id.data);
  await unpairTv(id.data);
  await audit({ id: user.id, username: user.username }, 'tv.unpair', 'tv', id.data);
  if (tv) notifyTv('disconnected', tv.name, user);
  return { ok: true };
});
