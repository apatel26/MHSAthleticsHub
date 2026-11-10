import { api, ApiError, readJson } from '@/lib/http';
import { authenticateDevice, sendCommand, tvCookieName } from '@/lib/tv';
import { commandSchema } from '@/lib/timer/schema';

// Control from the TV itself. By design no sign-in is needed here: the paired-device cookie is the credential,
// and it can only ever control this one TV's timer.
export const POST = api({ auth: 'public' }, async ({ req }) => {
  const row = await authenticateDevice(req.cookies.get(tvCookieName())?.value);
  if (!row) throw new ApiError(401, 'This screen is not paired', 'NOT_PAIRED');
  const cmd = await readJson(req, commandSchema);
  const state = await sendCommand(row.id, cmd);
  return { serverNow: Date.now(), state };
});
