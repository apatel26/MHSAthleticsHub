import { api, ApiError } from '@/lib/http';
import { getTvState } from '@/lib/tv';
import { getSession } from '@/lib/team-sessions';
import { listNotifyTargets } from '@/lib/users';
import { planSwitch, sendSwitch } from '@/lib/notify';
import { later } from '@/lib/push';
import { pushConfig } from '@/lib/env';
import { audit } from '@/lib/audit';
import { assertNotLimited, recordAttempt } from '@/lib/rate-limit';
import { idSchema } from '@/lib/schemas';

// "1 minute warning" on the phone Remote: the heads-up before Switch groups. An urgent notification goes to the coaches in
// charge of the groups of the workout that is running, and to nobody else, so they can get their group ready. Unlike
// Switch groups it leaves the TV alone: no banner and no alarm in front of the athletes.
export const POST = api<{ id: string }>({ auth: 'user' }, async ({ params, user }) => {
  const id = idSchema.safeParse(params.id);
  if (!id.success) throw new ApiError(404, 'TV not found');

  // At most 10 presses a minute per TV, so a stuck button cannot flood the coaches.
  await assertNotLimited('switch_warning', id.data, 10, 1);
  await recordAttempt('switch_warning', id.data, false);

  const current = await getTvState(id.data);
  if (!current) throw new ApiError(404, 'TV not found');
  if (current.state.status === 'idle') throw new ApiError(409, 'Start a workout on this TV first.', 'NOT_RUNNING');

  const session = current.state.sessionId ? await getSession(current.state.sessionId) : null;
  const plan = planSwitch({ team: session?.team ?? current.state.team, groups: session?.groups ?? [] }, await listNotifyTargets(), 'warning');
  const pushOn = pushConfig() !== null;
  if (pushOn && plan.batches.length > 0) later(() => sendSwitch(plan)); // after the response, so the button feels instant
  await audit({ id: user.id, username: user.username }, 'timer.switch_warning', 'tv', id.data, { assigned: plan.assigned, notified: plan.recipients });

  return { ok: true, assigned: plan.assigned, notified: pushOn ? plan.recipients : 0, push: pushOn };
});
