import { api, ApiError } from '@/lib/http';
import { getTvSettings, getTvState, toInfo } from '@/lib/tv';
import { idSchema } from '@/lib/schemas';

// Live timer state for a phone remote. Polled about once a second.
export const GET = api<{ id: string }>({ auth: 'user' }, async ({ params }) => {
  const id = idSchema.safeParse(params.id);
  if (!id.success) throw new ApiError(404, 'TV not found');
  const found = await getTvState(id.data);
  if (!found) throw new ApiError(404, 'TV not found');
  return { serverNow: Date.now(), tv: toInfo(found.row), state: found.state, settings: getTvSettings(found.row) };
});
