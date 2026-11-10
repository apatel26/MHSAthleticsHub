import type { Metadata } from 'next';
import { requireUserPage } from '@/lib/auth';
import { listForDate } from '@/lib/team-sessions';
import { summarize } from '@/lib/session-summary';
import { listTvs } from '@/lib/tv';
import { ymdInTz } from '@/lib/time';
import { ControlClient } from './ControlClient';

export const metadata: Metadata = { title: 'Remote' };

export default async function ControlPage({ searchParams }: { searchParams: Promise<{ tv?: string }> }) {
  await requireUserPage();
  const { tv } = await searchParams;
  const [tvs, sessions] = await Promise.all([listTvs(), listForDate(ymdInTz())]);
  const options = tvs.map(t => ({ id: t.id, name: t.name, paired: t.paired, online: t.online }));
  const preferred = options.find(t => t.id === tv) ?? options.find(t => t.paired && t.online) ?? options.find(t => t.paired) ?? options[0];
  return <ControlClient tvs={options} initialTvId={preferred?.id ?? null} sessions={sessions.map(summarize)} />;
}
