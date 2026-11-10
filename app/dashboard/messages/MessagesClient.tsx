'use client';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Eye, EyeOff, Pencil, Plus, Trash2 } from 'lucide-react';
import { apiFetch, errorMessage } from '@/components/api';
import { EmptyState, Field, Modal, PageHeader, Spinner } from '@/components/ui';
import type { Message } from '@/lib/messages';

interface Draft {
  id: string | null;
  kind: 'quote' | 'message';
  text: string;
  author: string;
}

export function MessagesClient({ initial }: { initial: Message[] }) {
  const [messages, setMessages] = useState(initial);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);

  async function reload() {
    const r = await apiFetch<{ messages: Message[] }>('/api/messages');
    setMessages(r.messages);
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!draft || saving || !draft.text.trim()) return;
    setSaving(true);
    try {
      const body = { kind: draft.kind, text: draft.text.trim(), author: draft.author.trim() };
      if (draft.id) await apiFetch(`/api/messages/${draft.id}`, { method: 'PATCH', body });
      else await apiFetch('/api/messages', { body });
      setDraft(null);
      await reload();
      toast.success(draft.id ? 'Saved' : 'Added to the TV rotation');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function toggle(m: Message) {
    try {
      await apiFetch(`/api/messages/${m.id}`, { method: 'PATCH', body: { active: !m.active } });
      await reload();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async function remove(m: Message) {
    if (!window.confirm('Delete this from the TV rotation?')) return;
    try {
      await apiFetch(`/api/messages/${m.id}`, { method: 'DELETE' });
      await reload();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  return (
    <>
      <PageHeader
        title="Quotes & messages"
        subtitle="These rotate on the TV whenever no workout is running. Use them for motivation or announcements."
        actions={
          <button className="btn btn-primary" onClick={() => setDraft({ id: null, kind: 'quote', text: '', author: '' })}>
            <Plus size={16} /> Add
          </button>
        }
      />

      {messages.length === 0 ? (
        <EmptyState
          title="Nothing here yet"
          body="The TVs show no quotes until you add some. Add a motivational quote, or a message like “Meet Friday at 6”. Each TV can choose which ones it shows under TVs → Customize."
          action={
            <button className="btn btn-primary" onClick={() => setDraft({ id: null, kind: 'quote', text: '', author: '' })}>
              <Plus size={16} /> Add the first one
            </button>
          }
        />
      ) : (
        <ul className="grid gap-3">
          {messages.map(m => (
            <li key={m.id} className={`card flex flex-wrap items-start justify-between gap-3 p-4 ${m.active ? '' : 'opacity-60'}`}>
              <div className="min-w-0">
                <span className={`chip ${m.kind === 'quote' ? 'chip-accent' : ''}`}>{m.kind === 'quote' ? 'Quote' : 'Message'}</span>
                {!m.active ? <span className="chip ml-2">Hidden</span> : null}
                <p className="mt-2 whitespace-pre-wrap break-words text-lg font-semibold">{m.kind === 'quote' ? `“${m.text}”` : m.text}</p>
                {m.author ? <p className="text-sm text-ink-2">— {m.author}</p> : null}
              </div>
              <div className="flex items-center gap-2">
                <button className="btn btn-ghost btn-sm" onClick={() => toggle(m)} aria-label={m.active ? 'Hide from TV' : 'Show on TV'} title={m.active ? 'Hide from TV' : 'Show on TV'}>
                  {m.active ? <Eye size={14} /> : <EyeOff size={14} />}
                </button>
                <button className="btn btn-ghost btn-sm" onClick={() => setDraft({ id: m.id, kind: m.kind, text: m.text, author: m.author })} aria-label="Edit">
                  <Pencil size={14} />
                </button>
                <button className="btn btn-danger btn-sm" onClick={() => remove(m)} aria-label="Delete">
                  <Trash2 size={14} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Modal open={draft !== null} title={draft?.id ? 'Edit' : 'Add to the TV'} onClose={() => !saving && setDraft(null)}>
        {draft ? (
          <form onSubmit={save} className="space-y-4">
            <Field label="Type">
              <select className="input" value={draft.kind} onChange={e => setDraft({ ...draft, kind: e.target.value as Draft['kind'] })}>
                <option value="quote">Quote</option>
                <option value="message">Message / announcement</option>
              </select>
            </Field>
            <Field label="Text" hint={`${draft.text.length}/280`}>
              <textarea className="input min-h-[6rem]" value={draft.text} maxLength={280} onChange={e => setDraft({ ...draft, text: e.target.value })} autoFocus required />
            </Field>
            {draft.kind === 'quote' ? (
              <Field label="Who said it (optional)">
                <input className="input" value={draft.author} maxLength={80} onChange={e => setDraft({ ...draft, author: e.target.value })} />
              </Field>
            ) : null}
            <div className="flex justify-end gap-2">
              <button type="button" className="btn btn-ghost" onClick={() => setDraft(null)} disabled={saving}>
                Cancel
              </button>
              <button className="btn btn-primary" disabled={saving || !draft.text.trim()}>
                {saving ? <Spinner /> : null} Save
              </button>
            </div>
          </form>
        ) : null}
      </Modal>
    </>
  );
}
