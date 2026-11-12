import { api, ApiError, readJson } from '@/lib/http';
import { deleteSession, getSession, updateSession } from '@/lib/team-sessions';
import { audit } from '@/lib/audit';
import { notifyAssignments, notifySnapshot, notifyWorkout } from '@/lib/notify';
import { dayWord, sameWorkout } from '@/lib/push-messages';
import { idSchema, sessionUpdateSchema } from '@/lib/schemas';

function parseId(raw: string): string {
  const id = idSchema.safeParse(raw);
  if (!id.success) throw new ApiError(404, 'Session not found');
  return id.data;
}

export const GET = api<{ id: string }>({ auth: 'user' }, async ({ params }) => {
  const session = await getSession(parseId(params.id));
  if (!session) throw new ApiError(404, 'Session not found');
  return { session };
});

export const PUT = api<{ id: string }>({ auth: 'user' }, async ({ req, params, user }) => {
  const id = parseId(params.id);
  // `groups` is optional on an edit: leaving it out keeps the groups and coaches the workout has (see Coaches on Site).
  const input = await readJson(req, sessionUpdateSchema);
  const before = await notifySnapshot(() => getSession(id));
  const session = await updateSession(id, input);
  await audit({ id: user.id, username: user.username }, 'session.update', 'team_session', id, { date: input.date });
  // Announce real changes only, and only for today or tomorrow. A workout moved away from those days counts as removed.
  if (before && !sameWorkout(before, session)) {
    if (dayWord(session.date)) notifyWorkout('updated', session, user.id);
    else if (dayWord(before.date)) notifyWorkout('removed', before, user.id);
  }
  // Coaches newly put in charge of a group are told (only when we know what it was before, never guessing).
  if (before) notifyAssignments([{ before, after: session }], user.id);
  return { session };
});

export const DELETE = api<{ id: string }>({ auth: 'user' }, async ({ params, user }) => {
  const id = parseId(params.id);
  const before = await notifySnapshot(() => getSession(id));
  await deleteSession(id);
  await audit({ id: user.id, username: user.username }, 'session.delete', 'team_session', id);
  if (before) notifyWorkout('removed', before, user.id);
  return { ok: true };
});
