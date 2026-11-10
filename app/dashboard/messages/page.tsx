import type { Metadata } from 'next';
import { requireUserPage } from '@/lib/auth';
import { listMessages } from '@/lib/messages';
import { MessagesClient } from './MessagesClient';

export const metadata: Metadata = { title: 'Quotes & messages' };

export default async function MessagesPage() {
  await requireUserPage();
  return <MessagesClient initial={await listMessages()} />;
}
