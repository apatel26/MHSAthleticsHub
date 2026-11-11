import { z } from 'zod';
import { api, ApiError, readJson } from '@/lib/http';
import { copyDate, listForDate } from '@/lib/team-sessions';
import { audit } from '@/lib/audit';
import { notifyAssignments, notifyCopiedDay } from '@/lib/notify';
import { ymdSchema } from '@/lib/schemas';

const schema = z.object({ from: ymdSchema, to: ymdSchema }).strict();
const MAX_COPY = 30;

// "Same as last Monday": copies every team session from one day onto another.
export const POST = api({ auth: 'user' }, async ({ req, user }) => {
  const { from, to } = await readJson(req, schema);
  if (from === to) throw new ApiError(400, 'Choose a different day to copy to');
  const source = await listForDate(from);
  if (source.length === 0) throw new ApiError(400, 'There is nothing scheduled on that day to copy');
  if (source.length > MAX_COPY) throw new ApiError(400, `That day has more than ${MAX_COPY} sessions`);
  const created = await copyDate(from, to, user.id);
  await audit({ id: user.id, username: user.username }, 'session.copy_day', 'team_session', undefined, { from, to, count: created.length });
  notifyCopiedDay(to, created, user.id); // one notification for the whole day, not one per team
  notifyAssignments(created.map(after => ({ before: null, after })), user.id); // each coach gets one message listing their new groups
  return { sessions: created };
});
