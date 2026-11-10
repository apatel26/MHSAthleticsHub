import type { Metadata } from 'next';
import { requireUserPage } from '@/lib/auth';
import { pushConfig } from '@/lib/env';
import { SettingsClient } from './SettingsClient';

export const metadata: Metadata = { title: 'Settings' };

export default async function SettingsPage() {
  const u = await requireUserPage();
  return (
    <SettingsClient
      user={{ id: u.id, fullName: u.fullName, username: u.username, email: u.email, theme: u.theme, digestEnabled: u.digestEnabled }}
      pushAppId={pushConfig()?.appId ?? null}
    />
  );
}
