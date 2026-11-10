import type { ReactNode } from 'react';
import { requireUserPage } from '@/lib/auth';
import { pushConfig } from '@/lib/env';
import { DashboardShell } from '@/components/DashboardShell';
import { PushProvider } from '@/components/PushProvider';

// The real authorisation check for every dashboard page (proxy.ts only does a quick cookie pre-check).
export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const user = await requireUserPage();
  return (
    <>
      <PushProvider appId={pushConfig()?.appId ?? null} userId={user.id} />
      <DashboardShell user={{ fullName: user.fullName, username: user.username }}>{children}</DashboardShell>
    </>
  );
}
