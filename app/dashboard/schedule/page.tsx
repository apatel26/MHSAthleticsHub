import type { Metadata } from 'next';
import { requireUserPage } from '@/lib/auth';
import { listRange } from '@/lib/team-sessions';
import { listTvs } from '@/lib/tv';
import { listUsers } from '@/lib/users';
import { addDaysYmd, startOfWeekYmd, ymdInTz } from '@/lib/time';
import { ScheduleClient } from './ScheduleClient';

export const metadata: Metadata = { title: 'Schedule' };

export default async function SchedulePage() {
  await requireUserPage();
  const today = ymdInTz();
  const start = startOfWeekYmd(today);
  const [sessions, tvs, users] = await Promise.all([listRange(start, addDaysYmd(start, 6)), listTvs(), listUsers()]);
  return (
    <ScheduleClient
      today={today}
      initialSessions={sessions}
      tvs={tvs.map(t => ({ id: t.id, name: t.name, paired: t.paired, online: t.online }))}
      people={users.map(u => ({ id: u.id, name: u.fullName, active: u.active }))}
    />
  );
}
