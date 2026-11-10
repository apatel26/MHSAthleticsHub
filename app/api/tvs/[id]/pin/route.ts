import { api, ApiError } from '@/lib/http';
import { regeneratePin } from '@/lib/tv';
import { audit } from '@/lib/audit';
import { idSchema } from '@/lib/schemas';

// A fresh 24-hour pairing PIN (for re-pairing a TV or pairing a replacement screen).
export const POST = api<{ id: string }>({ auth: 'user' }, async ({ params, user }) => {
  const id = idSchema.safeParse(params.id);
  if (!id.success) throw new ApiError(404, 'TV not found');
  const pin = await regeneratePin(id.data);
  await audit({ id: user.id, username: user.username }, 'tv.new_pin', 'tv', id.data);
  return { pin };
});
