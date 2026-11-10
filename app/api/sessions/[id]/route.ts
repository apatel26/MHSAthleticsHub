import { api, ApiError, readJson } from '@/lib/http';
import { deleteSession, getSession, updateSession } from '@/lib/team-sessions';
import { audit } from '@/lib/audit';
import { idSchema, sessionInputSchema } from '@/lib/schemas';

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
  const input = await readJson(req, sessionInputSchema);
  const session = await updateSession(id, input);
  await audit({ id: user.id, username: user.username }, 'session.update', 'team_session', id, { date: input.date });
  return { session };
});

export const DELETE = api<{ id: string }>({ auth: 'user' }, async ({ params, user }) => {
  const id = parseId(params.id);
  await deleteSession(id);
  await audit({ id: user.id, username: user.username }, 'session.delete', 'team_session', id);
  return { ok: true };
});
