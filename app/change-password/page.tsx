import type { Metadata } from 'next';
import Image from 'next/image';
import { redirect } from 'next/navigation';
import { requireUserPage } from '@/lib/auth';
import { getLoginNote } from '@/lib/users';
import { ChangePasswordForm } from '@/components/ChangePasswordForm';

export const metadata: Metadata = { title: 'Choose a new password' };

export default async function ChangePasswordPage() {
  const user = await requireUserPage({ allowPasswordChange: true });
  // Only people who were given a temporary password land here. Everyone else changes it in Settings.
  if (!user.mustChangePassword) redirect('/dashboard/settings');
  const first = user.fullName.split(' ')[0] || user.fullName;
  const note = await getLoginNote(user.id);
  return (
    <main className="flex min-h-screen items-center justify-center px-5 py-10">
      <div className="w-full max-w-md">
        <div className="mb-8 flex justify-center">
          <Image src="/logo-sm.png" alt="MHS Athletics Hub" width={480} height={320} priority className="h-auto w-56" />
        </div>
        <div className="card p-6 sm:p-8">
          <h1 className="text-2xl font-extrabold tracking-tight">Welcome, {first}</h1>
          <p className="mb-6 mt-2 text-sm text-ink-2">
            You signed in with a temporary password. Choose your own to continue. You will use it from now on.
          </p>
          {note ? (
            <p className="mb-6 whitespace-pre-wrap rounded-xl border border-line-2 bg-bg p-3 text-sm">
              <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-ink-3">Note from your administrator</span>
              {note}
            </p>
          ) : null}
          <ChangePasswordForm forced />
        </div>
      </div>
    </main>
  );
}
