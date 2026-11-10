import type { ReactNode } from 'react';
import { requireUserPage } from '@/lib/auth';
import { DashboardShell } from '@/components/DashboardShell';

// The real authorisation check for every dashboard page (proxy.ts only does a quick cookie pre-check).
export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const user = await requireUserPage();
  return <DashboardShell user={{ fullName: user.fullName, username: user.username }}>{children}</DashboardShell>;
}
