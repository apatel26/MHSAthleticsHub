'use client';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Copy, KeyRound, Pencil, Plus, Trash2, UserCheck, UserX } from 'lucide-react';
import { apiFetch, errorMessage } from '@/components/api';
import { Field, Modal, PageHeader, Spinner } from '@/components/ui';
import type { PublicUser } from '@/lib/users';

function lastLogin(iso: string | null): string {
  if (!iso) return 'Never signed in';
  return `Last sign-in ${new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Chicago' })}`;
}

const suggestUsername = (email: string) =>
  email
    .split('@')[0]
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, 32);

// ── Password options (same choices as JacketOps) ───────────────────────────
interface Creds {
  mode: 'temp' | 'custom';
  password: string;
  requireChange: boolean;
  note: string;
  emailLogin: boolean;
}
const defaultCreds = (): Creds => ({ mode: 'temp', password: '', requireChange: true, note: '', emailLogin: true });
const toPayload = (c: Creds) => ({
  mode: c.mode,
  ...(c.mode === 'custom' ? { password: c.password } : {}),
  requireChange: c.mode === 'custom' ? c.requireChange : true,
  note: c.mode === 'temp' || c.requireChange ? c.note : '',
  emailLogin: c.emailLogin,
});
const credsReady = (c: Creds) => c.mode === 'temp' || c.password.length >= 4;

function PasswordOptions({ value, onChange }: { value: Creds; onChange: (c: Creds) => void }) {
  const set = (patch: Partial<Creds>) => onChange({ ...value, ...patch });
  const showNote = value.mode === 'temp' || value.requireChange;
  return (
    <div className="space-y-3 rounded-xl border border-line bg-bg p-3">
      <div className="grid grid-cols-2 gap-2" role="group" aria-label="Password type">
        {(
          [
            ['temp', 'Issue temp password'],
            ['custom', 'Custom password'],
          ] as const
        ).map(([mode, label]) => (
          <button
            key={mode}
            type="button"
            aria-pressed={value.mode === mode}
            onClick={() => set({ mode, password: '' })}
            className={`btn btn-sm ${value.mode === mode ? 'btn-primary' : 'btn-ghost'}`}
          >
            {label}
          </button>
        ))}
      </div>
      {value.mode === 'temp' ? (
        <p className="text-xs text-ink-3">A temporary password is generated and shown once after you save. They must choose their own password the first time they sign in.</p>
      ) : (
        <>
          <Field label="Password" hint="At least 4 characters.">
            <input className="input" type="text" autoComplete="off" value={value.password} maxLength={72} onChange={e => set({ password: e.target.value })} />
          </Field>
          <label className="flex cursor-pointer items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={value.requireChange} onChange={e => set({ requireChange: e.target.checked })} />
            <span>
              Require them to set a new password the first time they sign in
              <span className="block text-xs text-ink-3">Unchecked: they sign in with this password and go straight in.</span>
            </span>
          </label>
        </>
      )}
      {showNote ? (
        <Field label="Note for them (optional)" hint="Shown to them on the screen where they choose a new password.">
          <input className="input" value={value.note} maxLength={200} placeholder="e.g. Ask Coach Smith if you need help" onChange={e => set({ note: e.target.value })} />
        </Field>
      ) : null}
      <label className="flex cursor-pointer items-center gap-2 text-sm">
        <input type="checkbox" checked={value.emailLogin} onChange={e => set({ emailLogin: e.target.checked })} />
        Email this login and password to them
      </label>
    </div>
  );
}

interface Result {
  name: string;
  username: string;
  tempPassword?: string;
  emailRequested: boolean;
  emailSent: boolean;
  title: string;
}

export function UsersClient({ initial, meId }: { initial: PublicUser[]; meId: string }) {
  const [users, setUsers] = useState(initial);
  const [form, setForm] = useState<{ fullName: string; email: string; username: string; touched: boolean; creds: Creds } | null>(null);
  const [edit, setEdit] = useState<{ id: string; fullName: string; email: string } | null>(null);
  const [reset, setReset] = useState<{ user: PublicUser; creds: Creds } | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  async function reload() {
    const r = await apiFetch<{ users: PublicUser[] }>('/api/users');
    setUsers(r.users);
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    if (!form || busy) return;
    setBusy(true);
    try {
      const r = await apiFetch<{ user: PublicUser; emailRequested: boolean; emailSent: boolean; tempPassword?: string }>('/api/users', {
        body: { fullName: form.fullName, email: form.email, username: form.username, credentials: toPayload(form.creds) },
      });
      setForm(null);
      await reload();
      setResult({ name: r.user.fullName, username: r.user.username, tempPassword: r.tempPassword, emailRequested: r.emailRequested, emailSent: r.emailSent, title: 'Account created' });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function doReset(e: FormEvent) {
    e.preventDefault();
    if (!reset || busy) return;
    setBusy(true);
    try {
      const r = await apiFetch<{ emailRequested: boolean; emailSent: boolean; tempPassword?: string }>(`/api/users/${reset.user.id}/reset`, { body: toPayload(reset.creds) });
      const u = reset.user;
      setReset(null);
      await reload();
      setResult({ name: u.fullName, username: u.username, tempPassword: r.tempPassword, emailRequested: r.emailRequested, emailSent: r.emailSent, title: 'Password reset' });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit(e: FormEvent) {
    e.preventDefault();
    if (!edit || busy) return;
    setBusy(true);
    try {
      await apiFetch(`/api/users/${edit.id}`, { method: 'PATCH', body: { fullName: edit.fullName, email: edit.email } });
      setEdit(null);
      await reload();
      toast.success('Saved');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function setActive(u: PublicUser, active: boolean) {
    if (!active && !window.confirm(`Deactivate ${u.fullName}? They will be signed out and cannot sign in.`)) return;
    try {
      await apiFetch(`/api/users/${u.id}`, { method: 'PATCH', body: { active } });
      await reload();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async function remove(u: PublicUser) {
    if (!window.confirm(`Permanently delete ${u.fullName}? This cannot be undone.`)) return;
    try {
      await apiFetch(`/api/users/${u.id}`, { method: 'DELETE' });
      await reload();
      toast.success('Account deleted');
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success('Copied');
    } catch {
      toast.error('Could not copy. Select it and copy by hand.');
    }
  }

  return (
    <>
      <PageHeader
        title="People"
        subtitle="Everyone here can run workouts and manage the Hub. Choose how each person's login is set up."
        actions={
          <button className="btn btn-primary" onClick={() => setForm({ fullName: '', email: '', username: '', touched: false, creds: defaultCreds() })}>
            <Plus size={16} /> Add a person
          </button>
        }
      />

      <ul className="grid gap-3">
        {users.map(u => (
          <li key={u.id} className={`card flex flex-wrap items-center justify-between gap-3 p-4 ${u.active ? '' : 'opacity-60'}`}>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="truncate text-lg font-extrabold">{u.fullName}</h3>
                {u.id === meId ? <span className="chip chip-accent">You</span> : null}
                {!u.active ? <span className="chip chip-danger">Deactivated</span> : null}
                {u.active && u.mustChangePassword ? <span className="chip">Hasn&apos;t set a password yet</span> : null}
              </div>
              <p className="truncate text-sm text-ink-2">
                @{u.username} · {u.email}
              </p>
              <p className="text-xs text-ink-3">{lastLogin(u.lastLoginAt)}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button className="btn btn-ghost btn-sm" onClick={() => setEdit({ id: u.id, fullName: u.fullName, email: u.email })}>
                <Pencil size={14} /> Edit
              </button>
              {u.id !== meId ? (
                <>
                  <button className="btn btn-ghost btn-sm" onClick={() => setReset({ user: u, creds: defaultCreds() })}>
                    <KeyRound size={14} /> Reset password
                  </button>
                  {u.active ? (
                    <button className="btn btn-ghost btn-sm" onClick={() => setActive(u, false)}>
                      <UserX size={14} /> Deactivate
                    </button>
                  ) : (
                    <button className="btn btn-ghost btn-sm" onClick={() => setActive(u, true)}>
                      <UserCheck size={14} /> Reactivate
                    </button>
                  )}
                  <button className="btn btn-danger btn-sm" onClick={() => remove(u)} aria-label={`Delete ${u.fullName}`}>
                    <Trash2 size={14} />
                  </button>
                </>
              ) : null}
            </div>
          </li>
        ))}
      </ul>

      <Modal open={form !== null} title="Add a person" onClose={() => !busy && setForm(null)}>
        {form ? (
          <form onSubmit={create} className="space-y-4">
            <Field label="Full name">
              <input className="input" value={form.fullName} maxLength={80} onChange={e => setForm({ ...form, fullName: e.target.value })} autoFocus required />
            </Field>
            <Field label="Email" hint="Only used for notifications (login details and the daily workout email). They sign in with their username.">
              <input
                className="input"
                type="email"
                value={form.email}
                maxLength={254}
                onChange={e => setForm({ ...form, email: e.target.value, username: form.touched ? form.username : suggestUsername(e.target.value) })}
                autoComplete="off"
                required
              />
            </Field>
            <Field label="Username" hint="3-32 letters, numbers, dots, dashes or underscores.">
              <input
                className="input"
                value={form.username}
                maxLength={32}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                onChange={e => setForm({ ...form, username: e.target.value.toLowerCase(), touched: true })}
                required
              />
            </Field>
            <PasswordOptions value={form.creds} onChange={creds => setForm({ ...form, creds })} />
            <div className="flex justify-end gap-2">
              <button type="button" className="btn btn-ghost" onClick={() => setForm(null)} disabled={busy}>
                Cancel
              </button>
              <button className="btn btn-primary" disabled={busy || !form.fullName.trim() || !form.email || form.username.length < 3 || !credsReady(form.creds)}>
                {busy ? <Spinner /> : null} Create person
              </button>
            </div>
          </form>
        ) : null}
      </Modal>

      <Modal open={reset !== null} title={`Reset password${reset ? `: ${reset.user.fullName}` : ''}`} onClose={() => !busy && setReset(null)}>
        {reset ? (
          <form onSubmit={doReset} className="space-y-4">
            <p className="text-sm text-ink-2">They will be signed out everywhere. Their old password stops working immediately.</p>
            <PasswordOptions value={reset.creds} onChange={creds => setReset({ ...reset, creds })} />
            <div className="flex justify-end gap-2">
              <button type="button" className="btn btn-ghost" onClick={() => setReset(null)} disabled={busy}>
                Cancel
              </button>
              <button className="btn btn-primary" disabled={busy || !credsReady(reset.creds)}>
                {busy ? <Spinner /> : null} Reset password
              </button>
            </div>
          </form>
        ) : null}
      </Modal>

      <Modal open={edit !== null} title="Edit person" onClose={() => !busy && setEdit(null)}>
        {edit ? (
          <form onSubmit={saveEdit} className="space-y-4">
            <Field label="Full name">
              <input className="input" value={edit.fullName} maxLength={80} onChange={e => setEdit({ ...edit, fullName: e.target.value })} autoFocus required />
            </Field>
            <Field label="Email">
              <input className="input" type="email" value={edit.email} maxLength={254} onChange={e => setEdit({ ...edit, email: e.target.value })} required />
            </Field>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn btn-ghost" onClick={() => setEdit(null)} disabled={busy}>
                Cancel
              </button>
              <button className="btn btn-primary" disabled={busy}>
                {busy ? <Spinner /> : null} Save
              </button>
            </div>
          </form>
        ) : null}
      </Modal>

      <Modal open={result !== null} title={result?.title ?? ''} onClose={() => setResult(null)}>
        {result ? (
          <div className="space-y-4">
            <p className="text-sm text-ink-2">
              <strong className="text-ink">{result.name}</strong> can sign in with the username below.
              {result.emailRequested ? (result.emailSent ? ' Their login details were emailed.' : ' The email could not be sent, so give them the details yourself.') : ''}
            </p>
            <dl className="rounded-xl border border-line-2 bg-bg p-4 font-mono text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-ink-3">Username</dt>
                <dd>{result.username}</dd>
              </div>
              {result.tempPassword ? (
                <div className="mt-2 flex items-center justify-between gap-4">
                  <dt className="text-ink-3">Temporary password</dt>
                  <dd className="flex items-center gap-2 text-lg font-bold text-accent">
                    {result.tempPassword}
                    <button type="button" className="btn btn-ghost btn-sm !px-2" onClick={() => copy(result.tempPassword as string)} aria-label="Copy password">
                      <Copy size={14} />
                    </button>
                  </dd>
                </div>
              ) : null}
            </dl>
            {result.tempPassword ? <p className="text-xs text-ink-3">The temporary password is shown only this once.</p> : null}
            <div className="flex justify-end">
              <button className="btn btn-primary" onClick={() => setResult(null)}>
                Done
              </button>
            </div>
          </div>
        ) : null}
      </Modal>
    </>
  );
}
