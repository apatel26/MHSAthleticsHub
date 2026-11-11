'use client';
import { useState } from 'react';
import { toast } from 'sonner';
import { BookMarked, CalendarPlus, ChevronDown, ChevronRight, ChevronUp, Folder, FolderOpen, FolderPlus, GripVertical, Pencil, Search, Trash2 } from 'lucide-react';
import { apiFetch, errorMessage } from '@/components/api';
import { ApplyPresetModal, EditPresetModal, FolderModal } from '@/components/PresetModals';
import { Spinner } from '@/components/ui';
import type { PresetsData } from '@/components/usePresets';
import { arrangePresets, describePreset, folderOrder, placeBefore, stepInList, withOrder, type Preset, type PresetFolder } from '@/lib/preset-model';

const NO_FOLDER = 'none';

/**
 * The Presets panel on the left of the Schedule page. Presets are saved workouts: pick one, choose the days, and it is added
 * to each of them. They live in folders (drag a preset onto a folder, or use Edit). On a phone the panel folds away.
 */
export function PresetsPanel({ data, date, today, onApplied }: { data: PresetsData; date: string; today: string; onApplied: (firstDate: string) => void }) {
  const [open, setOpen] = useState(false); // phones only: from the "lg" size up the panel is always open
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropOn, setDropOn] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<{ id: string; before: boolean } | null>(null); // the preset a drag is hovering, and which half
  const [applying, setApplying] = useState<Preset | null>(null);
  const [editing, setEditing] = useState<Preset | null>(null);
  const [folderModal, setFolderModal] = useState<{ folder: PresetFolder | null } | null>(null);

  const searching = query.trim() !== '';
  const groups = arrangePresets(data.folders, data.presets, query);
  const hasFolders = data.folders.length > 0;

  const toggleFolder = (key: string) =>
    setCollapsed(prev => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  async function removePreset(p: Preset) {
    if (!window.confirm(`Delete the preset "${p.name}"? Workouts already scheduled from it stay as they are.`)) return;
    try {
      await apiFetch(`/api/presets/${p.id}`, { method: 'DELETE' });
      toast.success('Preset deleted');
    } catch (e) {
      toast.error(errorMessage(e));
    }
    await data.reload();
  }

  async function removeFolder(f: PresetFolder) {
    const n = data.presets.filter(p => p.folderId === f.id).length;
    const kept = n === 0 ? '' : ` Its ${n} preset${n === 1 ? '' : 's'} will be kept and moved out of any folder.`;
    if (!window.confirm(`Delete the folder "${f.name}"?${kept}`)) return;
    try {
      await apiFetch(`/api/preset-folders/${f.id}`, { method: 'DELETE' });
      toast.success('Folder deleted');
    } catch (e) {
      toast.error(errorMessage(e));
    }
    await data.reload();
  }

  /** Shows the new order at once, then tells the server (and puts things back if that fails). */
  async function reorder(folderId: string | null, ids: string[]) {
    data.setPresets(list => withOrder(list, folderId, ids));
    try {
      const r = await apiFetch<{ ok: boolean; ordered?: boolean }>('/api/presets/reorder', { method: 'POST', body: { folderId, ids } });
      if (r.ordered === false) {
        // The folder move was saved, but this database cannot keep a custom order yet.
        toast('Moved. To keep your own order inside a folder, the database needs one small update first (the sort_order line in supabase/schema.sql).');
        await data.reload();
      }
    } catch (e) {
      toast.error(errorMessage(e));
      await data.reload();
    }
  }

  /**
   * A preset was dropped: right before another preset (beforeId), or at the end of a folder (beforeId null). Works across
   * folders too. Dropping it exactly where it already was does nothing.
   */
  function drop(presetId: string, folderId: string | null, beforeId: string | null) {
    const p = data.presets.find(x => x.id === presetId);
    if (!p) return;
    const current = folderOrder(data.presets, folderId);
    const ids = placeBefore(current, presetId, beforeId);
    if (p.folderId === folderId && ids.every((id, i) => id === current[i])) return;
    void reorder(folderId, ids);
  }

  /** The Move up / Move down buttons: the same thing as dragging, for phones and keyboards. */
  function step(g: { folder: PresetFolder | null; presets: Preset[] }, p: Preset, by: -1 | 1) {
    const ids = g.presets.map(x => x.id);
    const next = stepInList(ids, p.id, by);
    if (next !== ids) void reorder(g.folder?.id ?? null, next);
  }

  return (
    <aside aria-label="Workout presets" className="card p-3 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto" data-testid="presets-panel">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          className="flex min-w-0 items-center gap-2 text-left font-bold lg:pointer-events-none"
          aria-expanded={open}
          onClick={() => setOpen(o => !o)}
          data-testid="presets-toggle"
        >
          <BookMarked size={18} className="shrink-0 text-accent" />
          <span className="truncate">Presets</span>
          {data.status === 'ready' ? <span className="chip">{data.presets.length}</span> : null}
          <ChevronDown size={16} className={`shrink-0 text-ink-3 transition lg:hidden ${open ? 'rotate-180' : ''}`} aria-hidden />
        </button>
        {data.status === 'ready' ? (
          <button type="button" className="btn btn-ghost btn-sm shrink-0" onClick={() => setFolderModal({ folder: null })} data-testid="new-folder">
            <FolderPlus size={14} /> Folder
          </button>
        ) : null}
      </div>

      <div className={`${open ? 'block' : 'hidden'} mt-3 lg:block`}>
        {data.status === 'loading' ? (
          <p className="flex items-center gap-2 text-sm text-ink-3">
            <Spinner /> Loading presets…
          </p>
        ) : null}

        {data.status === 'not-ready' ? (
          <p className="rounded-xl border border-line-2 bg-bg px-3 py-2.5 text-sm text-ink-2" data-testid="presets-not-ready">
            {data.message}
          </p>
        ) : null}

        {data.status === 'error' ? (
          <div className="space-y-2 rounded-xl border border-line-2 bg-bg px-3 py-2.5 text-sm text-ink-2" role="alert">
            <p>{data.message || 'Could not load the presets.'}</p>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void data.reload()}>
              Try again
            </button>
          </div>
        ) : null}

        {data.status === 'ready' && data.presets.length === 0 && !hasFolders ? (
          <div className="rounded-xl border border-dashed border-line-2 px-3 py-4 text-center text-sm text-ink-2" data-testid="presets-empty">
            <p className="font-semibold text-ink">No presets yet</p>
            <p className="mt-1 text-xs text-ink-3">Open any workout and press “Save as preset”. Then apply it to as many days as you like.</p>
          </div>
        ) : null}

        {data.status === 'ready' && (data.presets.length > 0 || hasFolders) ? (
          <>
            {data.presets.length > 6 ? (
              <label className="relative mb-3 block">
                <span className="sr-only">Search presets</span>
                <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3" aria-hidden />
                <input className="input !pl-8" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search presets" data-testid="presets-search" />
              </label>
            ) : null}

            {searching && groups.length === 0 ? <p className="text-sm text-ink-3">No presets match “{query.trim()}”.</p> : null}

            <div className="space-y-2">
              {groups.map(g => {
                const key = g.folder?.id ?? NO_FOLDER;
                const expanded = searching || !collapsed.has(key);
                return (
                  <section
                    key={key}
                    data-testid={g.folder ? `folder-${g.folder.id}` : 'folder-none'}
                    onDragOver={e => {
                      if (!dragId) return;
                      e.preventDefault();
                      setDropOn(key);
                    }}
                    onDragLeave={e => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropOn(null);
                    }}
                    onDrop={e => {
                      e.preventDefault();
                      const id = dragId ?? e.dataTransfer.getData('text/plain');
                      setDropOn(null);
                      setDropAt(null);
                      setDragId(null);
                      if (id) drop(id, g.folder?.id ?? null, null); // not on a preset: it goes to the end of this folder
                    }}
                    className={`rounded-xl border p-1 transition ${dropOn === key ? 'border-accent bg-accent-sub' : 'border-transparent'}`}
                  >
                    {hasFolders ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg px-1.5 py-1.5 text-left text-sm font-bold hover:bg-bg-3"
                          aria-expanded={expanded}
                          onClick={() => toggleFolder(key)}
                        >
                          {expanded ? <ChevronDown size={14} className="shrink-0" /> : <ChevronRight size={14} className="shrink-0" />}
                          {expanded ? <FolderOpen size={15} className="shrink-0 text-accent" /> : <Folder size={15} className="shrink-0 text-accent" />}
                          <span className="truncate">{g.folder?.name ?? 'No folder'}</span>
                          <span className="ml-auto shrink-0 text-xs font-semibold text-ink-3">{g.presets.length}</span>
                        </button>
                        {g.folder ? (
                          <>
                            <button type="button" className="btn btn-ghost btn-sm !px-1.5" aria-label={`Rename folder ${g.folder.name}`} title="Rename folder" onClick={() => setFolderModal({ folder: g.folder })}>
                              <Pencil size={13} />
                            </button>
                            <button type="button" className="btn btn-ghost btn-sm !px-1.5" aria-label={`Delete folder ${g.folder.name}`} title="Delete folder" onClick={() => void removeFolder(g.folder!)}>
                              <Trash2 size={13} />
                            </button>
                          </>
                        ) : null}
                      </div>
                    ) : null}

                    {expanded ? (
                      g.presets.length > 0 ? (
                        <ul className="mt-1 space-y-1.5">
                          {g.presets.map((p, i) => {
                            const about = describePreset(p);
                            const here = dropAt?.id === p.id ? dropAt : null;
                            return (
                              <li
                                key={p.id}
                                draggable
                                onDragStart={e => {
                                  setDragId(p.id);
                                  e.dataTransfer.setData('text/plain', p.id);
                                  e.dataTransfer.effectAllowed = 'move';
                                }}
                                onDragEnd={() => {
                                  setDragId(null);
                                  setDropOn(null);
                                  setDropAt(null);
                                }}
                                onDragOver={e => {
                                  if (!dragId) return;
                                  e.preventDefault();
                                  if (searching) return; // while searching, rows are not drop spots: the folder takes it
                                  e.stopPropagation(); // the row decides where it goes, not the folder around it
                                  if (dragId === p.id) {
                                    setDropAt(null);
                                    return;
                                  }
                                  const r = e.currentTarget.getBoundingClientRect();
                                  const before = e.clientY < r.top + r.height / 2;
                                  setDropOn(null);
                                  setDropAt(cur => (cur?.id === p.id && cur.before === before ? cur : { id: p.id, before }));
                                }}
                                onDragLeave={e => {
                                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropAt(cur => (cur?.id === p.id ? null : cur));
                                }}
                                onDrop={e => {
                                  if (searching) return;
                                  e.preventDefault();
                                  e.stopPropagation();
                                  const id = dragId ?? e.dataTransfer.getData('text/plain');
                                  const before = here ? here.before : true;
                                  setDropOn(null);
                                  setDropAt(null);
                                  setDragId(null);
                                  if (!id || id === p.id) return;
                                  drop(id, g.folder?.id ?? null, before ? p.id : (g.presets[i + 1]?.id ?? null));
                                }}
                                data-testid={`preset-${p.id}`}
                                className={`rounded-lg border border-line bg-bg p-2.5 transition-shadow ${dragId === p.id ? 'opacity-50' : ''} ${
                                  here ? (here.before ? 'shadow-[0_-3px_0_0_var(--accent)]' : 'shadow-[0_3px_0_0_var(--accent)]') : ''
                                }`}
                              >
                                <div className="flex items-start gap-1.5">
                                  <GripVertical size={14} className="mt-0.5 hidden shrink-0 cursor-grab text-ink-3 lg:block" aria-hidden />
                                  <div className="min-w-0 flex-1">
                                    <p className="truncate text-sm font-semibold" title={p.name}>
                                      {p.name}
                                    </p>
                                    <p className="truncate text-xs text-ink-3" title={about}>
                                      {about}
                                    </p>
                                  </div>
                                  {!searching && g.presets.length > 1 ? (
                                    <div className="-my-1 flex shrink-0 flex-col">
                                      <button
                                        type="button"
                                        className="rounded p-1 text-ink-3 hover:bg-bg-3 hover:text-ink disabled:pointer-events-none disabled:opacity-25"
                                        aria-label={`Move ${p.name} up`}
                                        title="Move up"
                                        disabled={i === 0}
                                        onClick={() => step(g, p, -1)}
                                        data-testid="preset-up"
                                      >
                                        <ChevronUp size={15} />
                                      </button>
                                      <button
                                        type="button"
                                        className="rounded p-1 text-ink-3 hover:bg-bg-3 hover:text-ink disabled:pointer-events-none disabled:opacity-25"
                                        aria-label={`Move ${p.name} down`}
                                        title="Move down"
                                        disabled={i === g.presets.length - 1}
                                        onClick={() => step(g, p, 1)}
                                        data-testid="preset-down"
                                      >
                                        <ChevronDown size={15} />
                                      </button>
                                    </div>
                                  ) : null}
                                </div>
                                <div className="mt-2 flex items-center gap-1.5">
                                  <button type="button" className="btn btn-primary btn-sm flex-1" onClick={() => setApplying(p)} data-testid="preset-apply">
                                    <CalendarPlus size={14} /> Apply
                                  </button>
                                  <button type="button" className="btn btn-ghost btn-sm" aria-label={`Edit ${p.name}`} title="Rename or move" onClick={() => setEditing(p)} data-testid="preset-edit">
                                    <Pencil size={14} />
                                  </button>
                                  <button type="button" className="btn btn-danger btn-sm" aria-label={`Delete ${p.name}`} title="Delete" onClick={() => void removePreset(p)} data-testid="preset-delete">
                                    <Trash2 size={14} />
                                  </button>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      ) : (
                        <p className="px-2 pb-1.5 pt-1 text-xs text-ink-3">{g.folder ? 'Empty. Drag a preset here.' : ''}</p>
                      )
                    ) : null}
                  </section>
                );
              })}
            </div>
          </>
        ) : null}
      </div>

      {applying ? <ApplyPresetModal key={applying.id} preset={applying} firstDay={date} today={today} onClose={() => setApplying(null)} onApplied={onApplied} /> : null}
      {editing ? <EditPresetModal key={editing.id} preset={editing} folders={data.folders} onClose={() => setEditing(null)} onSaved={() => void data.reload()} /> : null}
      {folderModal ? <FolderModal key={folderModal.folder?.id ?? 'new'} folder={folderModal.folder} onClose={() => setFolderModal(null)} onSaved={() => void data.reload()} /> : null}
    </aside>
  );
}
