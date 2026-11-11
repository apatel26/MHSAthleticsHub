import { api, ApiError } from '@/lib/http';
import { getTvState, sendCommand } from '@/lib/tv';
import { getSession } from '@/lib/team-sessions';
import { listNotifyTargets } from '@/lib/users';
import { planSwitch, sendSwitch } from '@/lib/notify';
import { later } from '@/lib/push';
import { pushConfig } from '@/lib/env';
import { audit } from '@/lib/audit';
import { assertNotLimited, recordAttempt } from '@/lib/rate-limit';
import { idSchema } from '@/lib/schemas';

// "Switch groups" on the phone Remote. The TV flashes SWITCH GROUPS and sounds a loud alarm, and an urgent notification
// goes to the coaches in charge of the groups of the workout that is running, and to nobody else.
export const POST = api<{ id: string }>({ auth: 'user' }, async ({ params, user }) => {
  const id = idSchema.safeParse(params.id);
  if (!id.success) throw new ApiError(404, 'TV not found');

  // At most 10 presses a minute per TV, so a stuck button cannot flood the coaches.
  await assertNotLimited('switch_groups', id.data, 10, 1);
  await recordAttempt('switch_groups', id.data, false);

  const current = await getTvState(id.data);
  if (!current) throw new ApiError(404, 'TV not found');
  if (current.state.status === 'idle') throw new ApiError(409, 'Start a workout on this TV first.', 'NOT_RUNNING');

  await sendCommand(id.data, { type: 'switch' }); // the TV flashes and chimes

  const session = current.state.sessionId ? await getSession(current.state.sessionId) : null;
  const plan = planSwitch({ team: session?.team ?? current.state.team, groups: session?.groups ?? [] }, await listNotifyTargets());
  const pushOn = pushConfig() !== null;
  if (pushOn && plan.batches.length > 0) later(() => sendSwitch(plan)); // after the response, so the button feels instant
  await audit({ id: user.id, username: user.username }, 'timer.switch_groups', 'tv', id.data, { assigned: plan.assigned, notified: plan.recipients });

  return { ok: true, assigned: plan.assigned, notified: pushOn ? plan.recipients : 0, push: pushOn };
});
