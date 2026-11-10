'use client';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Check, Mail, Palette } from 'lucide-react';
import { apiFetch, errorMessage } from '@/components/api';
import { ChangePasswordForm } from '@/components/ChangePasswordForm';
import { PushCard } from '@/components/PushCard';
import { Field, PageHeader, Spinner } from '@/components/ui';
import { THEMES } from '@/lib/themes';

interface Props {
  user: { id: string; fullName: string; username: string; email: string; theme: string; digestEnabled: boolean };
  /** OneSignal App ID, or null when push notifications have not been set up for this site. */
  pushAppId: string | null;
}

export function SettingsClient({ user, pushAppId }: Props) {
  const [name, setName] = useState(user.fullName);
  const [savedName, setSavedName] = useState(user.fullName);
  const [theme, setTheme] = useState(user.theme);
  const [digest, setDigest] = useState(user.digestEnabled);
  const [savingName, setSavingName] = useState(false);
  const [email, setEmail] = useState(user.email);
  const [savedEmail, setSavedEmail] = useState(user.email);

  async function saveName(e: FormEvent) {
    e.preventDefault();
    const changedName = name.trim() !== savedName;
    const changedEmail = email.trim().toLowerCase() !== savedEmail;
    if (savingName || !name.trim() || !email.trim() || (!changedName && !changedEmail)) return;
    setSavingName(true);
    try {
      await apiFetch('/api/me', { method: 'PATCH', body: { ...(changedName ? { fullName: name.trim() } : {}), ...(changedEmail ? { email: email.trim() } : {}) } });
      setSavedName(name.trim());
      setSavedEmail(email.trim().toLowerCase());
      toast.success('Profile updated');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSavingName(false);
    }
  }

  async function pickTheme(id: string) {
    const previous = theme;
    setTheme(id);
    document.documentElement.setAttribute('data-theme', id); // instant preview
    try {
      await apiFetch('/api/me', { method: 'PATCH', body: { theme: id } });
    } catch (err) {
      setTheme(previous);
      document.documentElement.setAttribute('data-theme', previous);
      toast.error(errorMessage(err));
    }
  }

  async function toggleDigest() {
    const next = !digest;
    setDigest(next);
    try {
      await apiFetch('/api/me', { method: 'PATCH', body: { digestEnabled: next } });
      toast.success(next ? 'Daily email turned on' : 'Daily email turned off');
    } catch (err) {
      setDigest(!next);
      toast.error(errorMessage(err));
    }
  }

  return (
    <>
      <PageHeader title="Settings" subtitle={`Signed in as @${user.username}`} />

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card p-5">
          <h2 className="mb-4 text-lg font-bold">Profile</h2>
          <form onSubmit={saveName} className="space-y-4">
            <Field label="Full name">
              <input className="input" value={name} maxLength={80} onChange={e => setName(e.target.value)} />
            </Field>
            <Field label="Email" hint="Used only for notifications (login details and the daily workout email). You sign in with your username.">
              <input className="input" type="email" value={email} maxLength={254} onChange={e => setEmail(e.target.value)} autoComplete="email" />
            </Field>
            <button className="btn btn-primary" disabled={savingName || !name.trim() || !email.trim() || (name.trim() === savedName && email.trim().toLowerCase() === savedEmail)}>
              {savingName ? <Spinner /> : null} Save
            </button>
          </form>
        </section>

        <div className="space-y-6">
          <section className="card p-5">
            <h2 className="mb-1 flex items-center gap-2 text-lg font-bold">
              <Mail size={18} className="text-accent" /> Daily email
            </h2>
            <p className="mb-4 text-sm text-ink-2">Each morning, get an email listing the workouts scheduled for that day.</p>
            <button
              role="switch"
              aria-checked={digest}
              onClick={toggleDigest}
              className="flex w-full items-center justify-between rounded-xl border border-line-2 bg-bg px-4 py-3 text-left"
            >
              <span className="font-semibold">{digest ? 'On' : 'Off'}</span>
              <span className={`relative h-6 w-11 rounded-full transition ${digest ? 'bg-accent' : 'bg-bg-3'}`}>
                <i className={`absolute top-0.5 block h-5 w-5 rounded-full bg-white transition-all ${digest ? 'left-[1.4rem]' : 'left-0.5'}`} />
              </span>
            </button>
          </section>

          <PushCard appId={pushAppId} userId={user.id} />
        </div>

        <section className="card p-5 lg:col-span-2">
          <h2 className="mb-4 flex items-center gap-2 text-lg font-bold">
            <Palette size={18} className="text-accent" /> Appearance
          </h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {THEMES.map(t => (
              <button
                key={t.id}
                onClick={() => pickTheme(t.id)}
                aria-pressed={theme === t.id}
                className={`flex flex-col items-center gap-2 rounded-xl border p-3 text-sm font-semibold transition ${
                  theme === t.id ? 'border-accent bg-accent-sub' : 'border-line hover:bg-bg-3'
                }`}
              >
                <span className="flex h-10 w-10 items-center justify-center rounded-full" style={{ background: t.accent }}>
                  {theme === t.id ? <Check size={18} color="#000" /> : null}
                </span>
                {t.name}
              </button>
            ))}
          </div>
        </section>

        <section className="card p-5 lg:col-span-2">
          <h2 className="mb-1 text-lg font-bold">Change password</h2>
          <p className="mb-4 text-sm text-ink-2">Changing your password signs you out on every other device.</p>
          <div className="max-w-md">
            <ChangePasswordForm />
          </div>
        </section>
      </div>
    </>
  );
}
