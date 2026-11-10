import type { Metadata } from 'next';
import { requireUserPage } from '@/lib/auth';
import { listTvs } from '@/lib/tv';
import { TvsClient } from './TvsClient';

export const metadata: Metadata = { title: 'TVs' };

export default async function TvsPage() {
  await requireUserPage();
  return <TvsClient initialTvs={await listTvs()} />;
}
