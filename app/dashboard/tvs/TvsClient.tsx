'use client';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { Copy, KeyRound, Pencil, Plus, Settings2, Smartphone, Trash2, Tv, Unplug } from 'lucide-react';
import { apiFetch, errorMessage } from '@/components/api';
import { EmptyState, Field, Modal, PageHeader, Spinner } from '@/components/ui';
import { TvSettingsModal } from '@/components/TvSettingsModal';
import type { TvInfo } from '@/lib/tv';

function ago(iso: string | null): string {
  if (!iso) return 'never';
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

const prettyPin = (pin: string) => `${pin.slice(0, 4)} ${pin.slice(4)}`;

export function TvsClient({ initialTvs }: { initialTvs: TvInfo[] }) {
  const [tvs, setTvs] = useState(initialTvs);
  const [addOpen, setAddOpen] = useState(false);
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [pin, setPin] = useState<{ name: string; pin: string } | null>(null);
  const [rename, setRename] = useState<{ id: string; name: string } | null>(null);
  const [settingsFor, setSettingsFor] = useState<{ id: string; name: string } | null>(null);
  // Only read in the browser, after the PIN dialog opens (never during server rendering).
  const origin = pin ? window.location.origin : '';

  const refresh = useCallback(async () => {
    try {
      const r = await apiFetch<{ tvs: TvInfo[] }>('/api/tvs');
      setTvs(r.tvs);
    } catch {
      /* keep what we have */
    }
  }, []);

  // Online/Offline changes by itself, so refresh quietly every 3 seconds while the page is visible.
  useEffect(() => {
    const id = setInterval(() => !document.hidden && void refresh(), 3_000);
    return () => clearInterval(id);
  }, [refresh]);

  async function create(e: FormEvent) {
    e.preventDefault();
    if (creating || !name.trim()) return;
    setCreating(true);
    try {
      const r = await apiFetch<{ tv: TvInfo; pin: string }>('/api/tvs', { body: { name: name.trim() } });
      setPin({ name: r.tv.name, pin: r.pin });
      setAddOpen(false);
      setName('');
      await refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setCreating(false);
    }
  }

  async function newPin(tv: TvInfo) {
    try {
      const r = await apiFetch<{ pin: string }>(`/api/tvs/${tv.id}/pin`, { method: 'POST', body: {} });
      setPin({ name: tv.name, pin: r.pin });
      await refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async function unpair(tv: TvInfo) {
    if (!window.confirm(`Disconnect "${tv.name}"? The screen will ask for a new PIN.`)) return;
    try {
      await apiFetch(`/api/tvs/${tv.id}/unpair`, { method: 'POST', body: {} });
      toast.success('TV disconnected');
      await refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async function remove(tv: TvInfo) {
    if (!window.confirm(`Delete "${tv.name}"? This cannot be undone.`)) return;
    try {
      await apiFetch(`/api/tvs/${tv.id}`, { method: 'DELETE' });
      toast.success('TV deleted');
      await refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async function saveRename(e: FormEvent) {
    e.preventDefault();
    if (!rename || !rename.name.trim()) return;
    try {
      await apiFetch(`/api/tvs/${rename.id}`, { method: 'PATCH', body: { name: rename.name.trim() } });
      setRename(null);
      await refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async function copyPin() {
    if (!pin) return;
    try {
      await navigator.clipboard.writeText(pin.pin);
      toast.success('PIN copied');
    } catch {
      toast.error('Could not copy. Type the PIN by hand.');
    }
  }

  return (
    <>
      <PageHeader
        title="TVs"
        subtitle="Each screen pairs once with a PIN and then stays connected, even after restarts."
        actions={
          <button className="btn btn-primary" onClick={() => setAddOpen(true)}>
            <Plus size={16} /> Add a TV
          </button>
        }
      />

      {tvs.length === 0 ? (
        <EmptyState
          title="No TVs yet"
          body="Add your weight room TV. You will get an 8-digit PIN to type on the TV's screen."
          action={
            <button className="btn btn-primary" onClick={() => setAddOpen(true)}>
              <Plus size={16} /> Add a TV
            </button>
          }
        />
      ) : (
        <div className="grid gap-4">
          {tvs.map(tv => (
            <article key={tv.id} className="card flex flex-wrap items-center justify-between gap-4 p-4 sm:p-5">
              <div className="flex min-w-0 items-center gap-4">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-accent-sub text-accent">
                  <Tv size={22} />
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="truncate text-lg font-extrabold">{tv.name}</h3>
                    {!tv.paired ? (
                      tv.pinActive ? <span className="chip chip-accent">Waiting for PIN</span> : <span className="chip chip-danger">PIN expired</span>
                    ) : tv.online ? (
                      <span className="chip chip-success">Online</span>
                    ) : (
                      <span className="chip chip-danger">Offline</span>
                    )}
                  </div>
                  <p className="text-sm text-ink-2">
                    {tv.paired ? `Last seen ${ago(tv.lastSeenAt)}` : 'Not connected to a screen yet'}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {tv.paired ? (
                  <Link href={`/dashboard/control?tv=${tv.id}`} className="btn btn-primary btn-sm">
                    <Smartphone size={14} /> Remote
                  </Link>
                ) : null}
                <button className="btn btn-ghost btn-sm" onClick={() => setSettingsFor({ id: tv.id, name: tv.name })}>
                  <Settings2 size={14} /> Customize
                </button>
                <button className="btn btn-ghost btn-sm" onClick={() => newPin(tv)}>
                  <KeyRound size={14} /> New PIN
                </button>
                <button className="btn btn-ghost btn-sm" onClick={() => setRename({ id: tv.id, name: tv.name })} aria-label="Rename">
                  <Pencil size={14} />
                </button>
                {tv.paired ? (
                  <button className="btn btn-ghost btn-sm" onClick={() => unpair(tv)}>
                    <Unplug size={14} /> Disconnect
                  </button>
                ) : null}
                <button className="btn btn-danger btn-sm" onClick={() => remove(tv)} aria-label="Delete">
                  <Trash2 size={14} />
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      <Modal open={addOpen} title="Add a TV" onClose={() => !creating && setAddOpen(false)}>
        <form onSubmit={create} className="space-y-4">
          <Field label="Name" hint="For example: Weight Room TV.">
            <input className="input" value={name} onChange={e => setName(e.target.value)} maxLength={60} autoFocus required />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn btn-ghost" onClick={() => setAddOpen(false)} disabled={creating}>
              Cancel
            </button>
            <button className="btn btn-primary" disabled={creating || !name.trim()}>
              {creating ? <Spinner /> : null} Create and get PIN
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={pin !== null} title={`Pair ${pin?.name ?? 'TV'}`} onClose={() => setPin(null)}>
        {pin ? (
          <div className="text-center">
            <p className="text-sm text-ink-2">Type this PIN on the TV&apos;s screen. It works once and expires in 24 hours.</p>
            <div className="my-6 rounded-2xl border border-line-2 bg-bg py-6 text-5xl font-extrabold tracking-[0.15em] text-accent" aria-label={`PIN ${pin.pin.split('').join(' ')}`}>
              {prettyPin(pin.pin)}
            </div>
            <ol className="mx-auto mb-6 max-w-sm list-decimal space-y-1 pl-5 text-left text-sm text-ink-2">
              <li>
                On the TV, open Chrome and go to <strong className="break-all text-ink">{origin || 'this site'}/tv</strong>
              </li>
              <li>Type the PIN above and press Connect.</li>
              <li>That is it. The TV stays connected.</li>
            </ol>
            <div className="flex justify-center gap-2">
              <button className="btn btn-ghost" onClick={copyPin}>
                <Copy size={16} /> Copy PIN
              </button>
              <button className="btn btn-primary" onClick={() => setPin(null)}>
                Done
              </button>
            </div>
            <p className="mt-4 text-xs text-ink-3">This PIN is shown only once. If you lose it, choose New PIN.</p>
          </div>
        ) : null}
      </Modal>

      <TvSettingsModal key={settingsFor?.id ?? 'none'} tv={settingsFor} onClose={() => setSettingsFor(null)} />

      <Modal open={rename !== null} title="Rename TV" onClose={() => setRename(null)}>
        {rename ? (
          <form onSubmit={saveRename} className="space-y-4">
            <Field label="Name">
              <input className="input" value={rename.name} onChange={e => setRename({ ...rename, name: e.target.value })} maxLength={60} autoFocus required />
            </Field>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn btn-ghost" onClick={() => setRename(null)}>
                Cancel
              </button>
              <button className="btn btn-primary" disabled={!rename.name.trim()}>
                Save
              </button>
            </div>
          </form>
        ) : null}
      </Modal>
    </>
  );
}
