'use client';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Check, KeyRound } from 'lucide-react';
import { apiFetch, errorMessage } from '@/components/api';
import { Field, Spinner } from '@/components/ui';

const RULES: { label: string; ok: (p: string) => boolean }[] = [
  { label: 'At least 10 characters', ok: p => p.length >= 10 },
  { label: 'A letter and a number', ok: p => /[A-Za-z]/.test(p) && /[0-9]/.test(p) },
];

export function ChangePasswordForm({ forced = false }: { forced?: boolean }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const mismatch = confirm.length > 0 && next !== confirm;
  const ready = current && RULES.every(r => r.ok(next)) && next === confirm;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !ready) return;
    setBusy(true);
    setError('');
    try {
      await apiFetch('/api/auth/change-password', { body: { currentPassword: current, newPassword: next } });
      if (forced) {
        // Deliberate full page load so the refreshed session cookie is used everywhere.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.href = '/dashboard';
        return;
      }
      toast.success('Password changed. Other devices were signed out.');
      setCurrent('');
      setNext('');
      setConfirm('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <Field label={forced ? 'Temporary password' : 'Current password'}>
        <input className="input" type="password" value={current} onChange={e => setCurrent(e.target.value)} autoComplete="current-password" required />
      </Field>
      <Field label="New password">
        <input className="input" type="password" value={next} onChange={e => setNext(e.target.value)} autoComplete="new-password" required />
      </Field>
      <ul className="space-y-1 text-xs">
        {RULES.map(r => (
          <li key={r.label} className={`flex items-center gap-2 ${r.ok(next) ? 'text-success' : 'text-ink-3'}`}>
            <Check size={13} /> {r.label}
          </li>
        ))}
      </ul>
      <Field label="Confirm new password">
        <input className="input" type="password" value={confirm} onChange={e => setConfirm(e.target.value)} autoComplete="new-password" required />
      </Field>
      {mismatch ? <p className="text-xs text-danger">The passwords do not match.</p> : null}

      <div role="alert" aria-live="polite" className={error ? 'rounded-lg bg-danger-sub px-3 py-2 text-sm text-danger' : 'sr-only'}>
        {error}
      </div>

      <button className="btn btn-primary w-full" disabled={busy || !ready}>
        {busy ? <Spinner /> : <KeyRound size={16} />}
        {busy ? 'Saving…' : forced ? 'Set password and continue' : 'Change password'}
      </button>
    </form>
  );
}
