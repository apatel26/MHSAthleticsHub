import { api, ApiError, readJson } from '@/lib/http';
import { getTv, sendCommand } from '@/lib/tv';
import { notifyEnabled, notifyStarted } from '@/lib/notify';
import { audit } from '@/lib/audit';
import { idSchema } from '@/lib/schemas';
import { commandSchema } from '@/lib/timer/schema';

// Control a TV from a phone (start, pause, next...). Only the fixed command set is accepted.
export const POST = api<{ id: string }>({ auth: 'user' }, async ({ req, params, user }) => {
  const id = idSchema.safeParse(params.id);
  if (!id.success) throw new ApiError(404, 'TV not found');
  const cmd = await readJson(req, commandSchema);
  const state = await sendCommand(id.data, cmd);
  if (cmd.type === 'start' || cmd.type === 'stop') {
    await audit({ id: user.id, username: user.username }, `timer.${cmd.type}`, 'tv', id.data);
  }
  if (cmd.type === 'start' && notifyEnabled()) {
    const tv = await getTv(id.data).catch(() => null); // never let a notification problem stop the workout from starting
    notifyStarted(state.team, state.title, tv?.name ?? 'the TV', user);
  }
  return { serverNow: Date.now(), state };
});
