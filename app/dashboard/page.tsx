import type { Metadata } from 'next';
import Link from 'next/link';
import { CalendarPlus, Smartphone, Tv } from 'lucide-react';
import { requireUserPage } from '@/lib/auth';
import { listForDate, summarize } from '@/lib/team-sessions';
import { listTvs } from '@/lib/tv';
import { listUsers } from '@/lib/users';
import { APP_TZ, formatYmdLong, ymdInTz } from '@/lib/time';
import { PageHeader, EmptyState } from '@/components/ui';
import { SessionCard } from '@/components/SessionCard';
import { LiveTvList } from '@/components/LiveTvList';

export const metadata: Metadata = { title: 'Today' };

function greeting(): string {
  const hour = Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hour12: false, timeZone: APP_TZ }).format(new Date())) % 24;
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

export default async function TodayPage() {
  const user = await requireUserPage();
  const today = ymdInTz();
  const [sessions, tvs, users] = await Promise.all([listForDate(today), listTvs(), listUsers()]);
  const summaries = sessions.map(summarize);
  const coachNames = Object.fromEntries(users.map(u => [u.id, u.fullName]));
  const tvOptions = tvs.map(t => ({ id: t.id, name: t.name, paired: t.paired, online: t.online }));
  const first = user.fullName.split(' ')[0] || user.fullName;

  return (
    <>
      <PageHeader
        title={`${greeting()}, ${first}`}
        subtitle={formatYmdLong(today)}
        actions={
          <>
            <Link href="/dashboard/schedule" className="btn btn-ghost">
              <CalendarPlus size={16} /> Plan a workout
            </Link>
            <Link href="/dashboard/control" className="btn btn-primary">
              <Smartphone size={16} /> Open remote
            </Link>
          </>
        }
      />

      <section className="mb-10">
        <h2 className="mb-3 text-sm font-bold uppercase tracking-widest text-ink-3">Today&apos;s workouts</h2>
        {summaries.length === 0 ? (
          <EmptyState
            title="Nothing scheduled today"
            body="Add each team's workout for the day. It will show up here, on the TV, and in the morning email."
            action={
              <Link href="/dashboard/schedule" className="btn btn-primary">
                <CalendarPlus size={16} /> Add a workout
              </Link>
            }
          />
        ) : (
          <div className="grid gap-4">
            {summaries.map(s => (
              <SessionCard key={s.id} s={s} tvs={tvOptions} coaches={coachNames} />
            ))}
          </div>
        )}
      </section>

      <section>
        <h2 className="mb-3 text-sm font-bold uppercase tracking-widest text-ink-3">Screens</h2>
        {tvs.length === 0 ? (
          <EmptyState
            title="No TV connected yet"
            body="Add the weight room TV, then type the PIN it gives you on the TV's screen."
            action={
              <Link href="/dashboard/tvs" className="btn btn-primary">
                <Tv size={16} /> Add a TV
              </Link>
            }
          />
        ) : (
          <LiveTvList initial={tvOptions} />
        )}
      </section>
    </>
  );
}
