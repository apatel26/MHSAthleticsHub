import { api, ApiError, readJson } from '@/lib/http';
import { getSession, setSessionGroups } from '@/lib/team-sessions';
import { audit } from '@/lib/audit';
import { notifyAssignments, notifySnapshot } from '@/lib/notify';
import { groupsUpdateSchema, idSchema } from '@/lib/schemas';

// "Coaches on Site" on a workout: replaces just its groups and the coaches in charge of each (an empty list takes them all
// off). The rest of the workout is never touched, so this cannot undo someone else's edit of the title or exercises.
export const PUT = api<{ id: string }>({ auth: 'user' }, async ({ req, params, user }) => {
  const id = idSchema.safeParse(params.id);
  if (!id.success) throw new ApiError(404, 'Session not found');
  const { groups } = await readJson(req, groupsUpdateSchema);
  const before = await notifySnapshot(() => getSession(id.data));
  const session = await setSessionGroups(id.data, groups);
  await audit({ id: user.id, username: user.username }, 'session.groups', 'team_session', id.data, {
    groups: groups.length,
    coaches: new Set(groups.flatMap(g => g.coachIds)).size,
  });
  // Coaches newly put in charge of a group are told (only when we know what it was before, never guessing). Nobody gets a
  // "workout updated" message for this: who is in charge has its own message, for the people affected.
  if (before) notifyAssignments([{ before, after: session }], user.id);
  return { session };
});
