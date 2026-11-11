import type { Metadata } from 'next';
import { requireUserPage } from '@/lib/auth';
import { pushConfig } from '@/lib/env';
import { emailEnabled } from '@/lib/email';
import { findById, getNotifyPrefs } from '@/lib/users';
import { defaultPrefs } from '@/lib/notify-prefs';
import { SettingsClient } from './SettingsClient';

export const metadata: Metadata = { title: 'Settings' };

export default async function SettingsPage() {
  const u = await requireUserPage();
  const row = await findById(u.id);
  return (
    <SettingsClient
      user={{ id: u.id, fullName: u.fullName, username: u.username, email: u.email, theme: u.theme }}
      pushAppId={pushConfig()?.appId ?? null}
      prefs={row ? getNotifyPrefs(row) : defaultPrefs()}
      emailReady={emailEnabled()}
    />
  );
}
