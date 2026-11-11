import type { Metadata } from 'next';
import Image from 'next/image';
import { redirect } from 'next/navigation';
import { CalendarDays, Smartphone, Timer } from 'lucide-react';
import { LoginForm } from '@/components/LoginForm';
import { getSessionUser } from '@/lib/auth';

export const metadata: Metadata = { title: 'Sign in' };

const POINTS = [
  { icon: Timer, title: 'Timers built for the weight room', body: 'Big, readable intervals on the gym TV, with the exercise and reps for every block.' },
  { icon: Smartphone, title: 'Run it from your phone', body: 'Start, pause and skip from anywhere in the room. The TV stays in sync.' },
  { icon: CalendarDays, title: 'Plan every team, every day', body: 'Build workouts once and the schedule, the TV and the morning email all follow.' },
];

export default async function LoginPage() {
  // Already signed in with a session the database still accepts? Go straight to the app. A cookie that is correctly signed but no
  // longer valid (account turned off, password reset, signed out everywhere) must NOT redirect: the dashboard sends it here, so
  // redirecting back is what made Safari give up with "too many redirects". If this check itself fails, just show the form.
  const user = await getSessionUser().catch(() => null);
  if (user) redirect(user.mustChangePassword ? '/change-password' : '/dashboard');

  return (
    <main className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      <section className="relative hidden flex-col items-center justify-center gap-14 overflow-hidden border-r border-line bg-bg-2 p-12 lg:flex">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-70"
          style={{ background: 'radial-gradient(60% 50% at 50% 35%, var(--accent-sub) 0%, transparent 70%)' }}
        />
        <div className="relative flex w-full justify-center">
          <Image src="/logo.png" alt="MHS Athletics Hub" width={960} height={640} priority className="h-auto w-full max-w-lg" />
        </div>
        <ul className="relative w-full max-w-md space-y-5">
          {POINTS.map(p => (
            <li key={p.title} className="flex gap-4">
              <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-sub text-accent">
                <p.icon size={20} />
              </span>
              <span>
                <span className="block font-semibold">{p.title}</span>
                <span className="block text-sm text-ink-2">{p.body}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="flex items-center justify-center px-5 py-10 sm:px-10">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex justify-center lg:hidden">
            <Image src="/logo-sm.png" alt="MHS Athletics Hub" width={480} height={320} priority className="h-auto w-64" />
          </div>
          <h1 className="text-center text-3xl font-extrabold tracking-tight lg:text-left">Welcome back</h1>
          <p className="mb-8 mt-2 text-center text-sm text-ink-2 lg:text-left">Sign in to run workouts and manage the schedule.</p>
          <LoginForm />
          <p className="mt-8 text-center text-xs text-ink-3">Accounts are created by a department administrator.</p>
        </div>
      </section>
    </main>
  );
}
