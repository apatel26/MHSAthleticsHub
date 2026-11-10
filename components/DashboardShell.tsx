'use client';
import { useState, type ReactNode } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { CalendarDays, LayoutDashboard, LogOut, Menu, MessageSquareQuote, Settings, Smartphone, Tv, Users, X } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch, errorMessage } from '@/components/api';
import { pushLogout } from '@/components/push';

const NAV = [
  { href: '/dashboard', label: 'Today', icon: LayoutDashboard, exact: true },
  { href: '/dashboard/schedule', label: 'Schedule', icon: CalendarDays },
  { href: '/dashboard/control', label: 'Remote', icon: Smartphone },
  { href: '/dashboard/tvs', label: 'TVs', icon: Tv },
  { href: '/dashboard/messages', label: 'Quotes', icon: MessageSquareQuote },
  { href: '/dashboard/users', label: 'People', icon: Users },
  { href: '/dashboard/settings', label: 'Settings', icon: Settings },
];

export function DashboardShell({ user, children }: { user: { fullName: string; username: string }; children: ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  async function signOut() {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST', body: {} });
    } catch (err) {
      // Do not pretend it worked: going to /login while still signed in just bounces back to the dashboard.
      toast.error(`Could not sign you out: ${errorMessage(err)}. Please try again.`);
      return;
    }
    // Unlink this device from the account so the next person to sign in here does not get their notifications.
    await pushLogout();
    // Deliberate full page load: clears all client state after signing out.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = '/login';
  }

  const links = (
    <nav className="flex flex-col gap-1" aria-label="Main">
      {NAV.map(item => {
        const active = item.exact ? pathname === item.href : pathname.startsWith(item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={() => setOpen(false)}
            aria-current={active ? 'page' : undefined}
            className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition ${
              active ? 'bg-accent-sub text-accent' : 'text-ink-2 hover:bg-bg-3 hover:text-ink'
            }`}
          >
            <item.icon size={18} /> {item.label}
          </Link>
        );
      })}
    </nav>
  );

  const account = (
    <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-bg px-3 py-2.5">
      <div className="min-w-0">
        <div className="truncate text-sm font-semibold">{user.fullName}</div>
        <div className="truncate text-xs text-ink-3">@{user.username}</div>
      </div>
      <button className="btn btn-ghost btn-sm" onClick={signOut} aria-label="Sign out" title="Sign out">
        <LogOut size={15} />
      </button>
    </div>
  );

  return (
    <div className="min-h-screen md:grid md:grid-cols-[16.5rem_1fr]">
      <aside className="sticky top-0 hidden h-screen flex-col gap-6 border-r border-line bg-bg-2 p-4 md:flex">
        <Link href="/dashboard" className="block px-1 pt-1">
          <Image src="/logo-sm.png" alt="MHS Athletics Hub" width={480} height={320} className="h-auto w-full" priority />
        </Link>
        <div className="flex-1 overflow-y-auto">{links}</div>
        {account}
      </aside>

      <div className="min-w-0">
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-line bg-bg-2 px-4 py-3 md:hidden">
          <Link href="/dashboard">
            <Image src="/logo-sm.png" alt="MHS Athletics Hub" width={480} height={320} className="h-10 w-auto" priority />
          </Link>
          <button className="btn btn-ghost btn-sm" onClick={() => setOpen(o => !o)} aria-expanded={open} aria-label="Menu">
            {open ? <X size={18} /> : <Menu size={18} />}
          </button>
        </header>
        {open ? (
          <div className="fixed inset-x-0 top-[3.6rem] z-20 space-y-4 border-b border-line bg-bg-2 p-4 shadow-2xl md:hidden">
            {links}
            {account}
          </div>
        ) : null}
        <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-8">{children}</main>
      </div>
    </div>
  );
}
