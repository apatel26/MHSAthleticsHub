import { z } from 'zod';
import { api, ApiError, parseQuery, readJson } from '@/lib/http';
import { createSession, listForDate, listRange } from '@/lib/team-sessions';
import { audit } from '@/lib/audit';
import { notifyAssignments, notifyWorkout } from '@/lib/notify';
import { sessionInputSchema, ymdSchema } from '@/lib/schemas';

const MAX_RANGE_DAYS = 62;

const querySchema = z
  .object({ date: ymdSchema.optional(), from: ymdSchema.optional(), to: ymdSchema.optional() })
  .refine(v => v.date || (v.from && v.to), 'Provide date, or from and to');

export const GET = api({ auth: 'user' }, async ({ req }) => {
  const q = parseQuery(req, querySchema);
  if (q.date) return { sessions: await listForDate(q.date) };
  const days = (Date.parse(q.to!) - Date.parse(q.from!)) / 86_400_000;
  if (days < 0 || days > MAX_RANGE_DAYS) throw new ApiError(400, `Choose a range of up to ${MAX_RANGE_DAYS} days`);
  return { sessions: await listRange(q.from!, q.to!) };
});

export const POST = api({ auth: 'user' }, async ({ req, user }) => {
  const input = await readJson(req, sessionInputSchema);
  const session = await createSession(input, user.id);
  await audit({ id: user.id, username: user.username }, 'session.create', 'team_session', session.id, { date: input.date });
  notifyWorkout('added', session, user.id); // people hear about it (the way they chose) if it is for today or tomorrow
  notifyAssignments([{ before: null, after: session }], user.id); // coaches just put in charge of a group are told
  return { session };
});
