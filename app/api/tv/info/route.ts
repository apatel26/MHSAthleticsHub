import { api, ApiError } from '@/lib/http';
import { authenticateDevice, tvCookieName } from '@/lib/tv';
import { buildTvInfo } from '@/lib/tv-views';

// Today's team sessions and the rotating quotes/messages. Polled every ~30 seconds by the TV.
export const GET = api({ auth: 'public' }, async ({ req }) => {
  const row = await authenticateDevice(req.cookies.get(tvCookieName())?.value);
  if (!row) throw new ApiError(401, 'This screen is not paired', 'NOT_PAIRED');
  return { ...(await buildTvInfo()) };
});
