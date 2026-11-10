import type { Metadata } from 'next';
import { requireUserPage } from '@/lib/auth';
import { SettingsClient } from './SettingsClient';

export const metadata: Metadata = { title: 'Settings' };

export default async function SettingsPage() {
  const u = await requireUserPage();
  return <SettingsClient user={{ fullName: u.fullName, username: u.username, email: u.email, theme: u.theme, digestEnabled: u.digestEnabled }} />;
}
