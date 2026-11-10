import type { Metadata } from 'next';
import { requireUserPage } from '@/lib/auth';
import { listUsers } from '@/lib/users';
import { UsersClient } from './UsersClient';

export const metadata: Metadata = { title: 'People' };

export default async function UsersPage() {
  const me = await requireUserPage();
  return <UsersClient initial={await listUsers()} meId={me.id} />;
}
