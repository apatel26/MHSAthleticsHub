'use client';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { KeyRound, Pencil, Plus, Trash2, UserCheck, UserX } from 'lucide-react';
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

export function UsersClient({ initial, meId }: { initial: PublicUser[]; meId: string }) {
  const [users, setUsers] = useState(initial);
  const [form, setForm] = useState<{ fullName: string; email: string; username: string; touched: boolean } | null>(null);
  const [edit, setEdit] = useState<{ id: string; fullName: string; email: string } | null>(null);
  const [busy, setBusy] = useState(false);
  // Shown only when an email could not be sent, so the admin can hand the temporary password over in person.
  const [handoff, setHandoff] = useState<{ name: string; username: string; password: string } | null>(null);

  async function reload() {
    const r = await apiFetch<{ users: PublicUser[] }>('/api/users');
    setUsers(r.users);
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    if (!form || busy) return;
    setBusy(true);
    try {
      const r = await apiFetch<{ user: PublicUser; emailSent: boolean; tempPassword?: string }>('/api/users', {
        body: { fullName: form.fullName, email: form.email, username: form.username },
      });
      setForm(null);
      await reload();
      if (r.emailSent) toast.success(`Login details emailed to ${r.user.email}`);
      else if (r.tempPassword) setHandoff({ name: r.user.fullName, username: r.user.username, password: r.tempPassword });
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

  async function reset(u: PublicUser) {
    if (!window.confirm(`Reset ${u.fullName}'s password? They will be signed out and emailed a new temporary password.`)) return;
    try {
      const r = await apiFetch<{ emailSent: boolean; tempPassword?: string }>(`/api/users/${u.id}/reset`, { method: 'POST', body: {} });
      await reload();
      if (r.emailSent) toast.success(`New temporary password emailed to ${u.email}`);
      else if (r.tempPassword) setHandoff({ name: u.fullName, username: u.username, password: r.tempPassword });
    } catch (err) {
      toast.error(errorMessage(err));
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

  return (
    <>
      <PageHeader
        title="People"
        subtitle="Everyone here can run workouts and manage the Hub. New people get a temporary password by email."
        actions={
          <button className="btn btn-primary" onClick={() => setForm({ fullName: '', email: '', username: '', touched: false })}>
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
                  <button className="btn btn-ghost btn-sm" onClick={() => reset(u)}>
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
            <Field label="Email" hint="Their login details are sent here.">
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
            <p className="text-xs text-ink-3">A temporary password is generated and emailed. They must choose their own password the first time they sign in.</p>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn btn-ghost" onClick={() => setForm(null)} disabled={busy}>
                Cancel
              </button>
              <button className="btn btn-primary" disabled={busy || !form.fullName.trim() || !form.email || form.username.length < 3}>
                {busy ? <Spinner /> : null} Create and email login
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

      <Modal open={handoff !== null} title="Email could not be sent" onClose={() => setHandoff(null)}>
        {handoff ? (
          <div className="space-y-4">
            <p className="text-sm text-ink-2">
              The account for <strong className="text-ink">{handoff.name}</strong> was created, but the email did not go out. Give them these details in person. This is the only time the password is shown.
            </p>
            <dl className="rounded-xl border border-line-2 bg-bg p-4 font-mono text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-ink-3">Username</dt>
                <dd>{handoff.username}</dd>
              </div>
              <div className="mt-2 flex justify-between gap-4">
                <dt className="text-ink-3">Temporary password</dt>
                <dd className="text-lg font-bold text-accent">{handoff.password}</dd>
              </div>
            </dl>
            <div className="flex justify-end">
              <button className="btn btn-primary" onClick={() => setHandoff(null)}>
                Done
              </button>
            </div>
          </div>
        ) : null}
      </Modal>
    </>
  );
}
