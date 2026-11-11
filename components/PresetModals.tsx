'use client';
import { useState } from 'react';
import { toast } from 'sonner';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { apiFetch, errorMessage } from '@/components/api';
import { Field, Modal, Spinner } from '@/components/ui';
import { addMonthsYmd, monthGrid, monthLabel } from '@/lib/calendar';
import { MAX_APPLY_DAYS, defaultPresetName, describePreset, type Preset, type PresetFolder } from '@/lib/preset-model';
import { formatYmdShort } from '@/lib/time';
import type { TeamSession } from '@/lib/team-sessions';

const NEW_FOLDER = '__new__';

/** A folder choice: every folder, plus "No folder". */
function FolderSelect({ value, onChange, folders, allowNew = false }: { value: string; onChange: (v: string) => void; folders: PresetFolder[]; allowNew?: boolean }) {
  const sorted = [...folders].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  return (
    <select className="input" value={value} onChange={e => onChange(e.target.value)} data-testid="preset-folder-select">
      <option value="">No folder</option>
      {sorted.map(f => (
        <option key={f.id} value={f.id}>
          {f.name}
        </option>
      ))}
      {allowNew ? <option value={NEW_FOLDER}>New folder…</option> : null}
    </select>
  );
}

/** "Save as preset" on a workout. Mount it with `key={session.id}` so it starts fresh for each workout. */
export function SavePresetModal({ session, folders, onClose, onSaved }: { session: TeamSession; folders: PresetFolder[]; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(defaultPresetName(session));
  const [folder, setFolder] = useState('');
  const [newFolder, setNewFolder] = useState('');
  const [saving, setSaving] = useState(false);

  async function save() {
    if (saving) return;
    if (!name.trim()) return void toast.error('Give the preset a name.');
    if (folder === NEW_FOLDER && !newFolder.trim()) return void toast.error('Type a name for the new folder, or choose another one.');
    setSaving(true);
    try {
      let folderId: string | null = folder || null;
      if (folder === NEW_FOLDER) folderId = (await apiFetch<{ folder: PresetFolder }>('/api/preset-folders', { body: { name: newFolder.trim() } })).folder.id;
      await apiFetch('/api/presets', { body: { fromSessionId: session.id, name: name.trim(), folderId } });
      toast.success('Saved as a preset. Find it on the left.');
      onSaved();
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
      setSaving(false);
    }
  }

  return (
    <Modal open title="Save as preset" onClose={() => !saving && onClose()}>
      <form
        className="space-y-4"
        onSubmit={e => {
          e.preventDefault();
          void save();
        }}
      >
        <p className="text-sm text-ink-2">
          Keeps <strong className="text-ink">{session.team}: {session.title}</strong> as a template: its blocks, exercises, notes and group names. You pick the days when you apply it, and choose the coaches on each day.
        </p>
        <Field label="Preset name">
          <input className="input" value={name} maxLength={80} onChange={e => setName(e.target.value)} autoFocus required data-testid="preset-name" />
        </Field>
        <Field label="Folder">
          <FolderSelect value={folder} onChange={setFolder} folders={folders} allowNew />
        </Field>
        {folder === NEW_FOLDER ? (
          <Field label="New folder name">
            <input className="input" value={newFolder} maxLength={40} onChange={e => setNewFolder(e.target.value)} placeholder="e.g. Football, off-season" data-testid="preset-new-folder" />
          </Field>
        ) : null}
        <div className="flex justify-end gap-2 border-t border-line pt-4">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={saving} data-testid="preset-save">
            {saving ? <Spinner /> : null} Save preset
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Rename a preset and/or move it to another folder. Mount it with `key={preset.id}`. */
export function EditPresetModal({ preset, folders, onClose, onSaved }: { preset: Preset; folders: PresetFolder[]; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(preset.name);
  const [folder, setFolder] = useState(preset.folderId ?? '');
  const [saving, setSaving] = useState(false);

  async function save() {
    if (saving) return;
    if (!name.trim()) return void toast.error('Give the preset a name.');
    setSaving(true);
    try {
      await apiFetch(`/api/presets/${preset.id}`, { method: 'PATCH', body: { name: name.trim(), folderId: folder || null } });
      toast.success('Preset updated');
      onSaved();
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
      setSaving(false);
    }
  }

  return (
    <Modal open title="Edit preset" onClose={() => !saving && onClose()}>
      <form
        className="space-y-4"
        onSubmit={e => {
          e.preventDefault();
          void save();
        }}
      >
        <Field label="Preset name">
          <input className="input" value={name} maxLength={80} onChange={e => setName(e.target.value)} autoFocus required data-testid="preset-name" />
        </Field>
        <Field label="Folder">
          <FolderSelect value={folder} onChange={setFolder} folders={folders} />
        </Field>
        <p className="text-xs text-ink-3">To change the blocks inside a preset, apply it to a day, edit that workout, then save it as a new preset and delete the old one.</p>
        <div className="flex justify-end gap-2 border-t border-line pt-4">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={saving} data-testid="preset-save">
            {saving ? <Spinner /> : null} Save changes
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Create a folder, or rename one (`folder` set). Mount it with a `key`. */
export function FolderModal({ folder, onClose, onSaved }: { folder: PresetFolder | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(folder?.name ?? '');
  const [saving, setSaving] = useState(false);

  async function save() {
    if (saving) return;
    if (!name.trim()) return void toast.error('Type a folder name.');
    setSaving(true);
    try {
      if (folder) await apiFetch(`/api/preset-folders/${folder.id}`, { method: 'PATCH', body: { name: name.trim() } });
      else await apiFetch('/api/preset-folders', { body: { name: name.trim() } });
      toast.success(folder ? 'Folder renamed' : 'Folder created');
      onSaved();
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
      setSaving(false);
    }
  }

  return (
    <Modal open title={folder ? 'Rename folder' : 'New folder'} onClose={() => !saving && onClose()}>
      <form
        className="space-y-4"
        onSubmit={e => {
          e.preventDefault();
          void save();
        }}
      >
        <Field label="Folder name">
          <input className="input" value={name} maxLength={40} onChange={e => setName(e.target.value)} autoFocus required placeholder="e.g. Football, off-season" data-testid="folder-name" />
        </Field>
        <div className="flex justify-end gap-2 border-t border-line pt-4">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={saving} data-testid="folder-save">
            {saving ? <Spinner /> : null} {folder ? 'Rename' : 'Create folder'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** A month you can tick any number of days in. */
function DayPicker({ month, onMonth, selected, onToggle, today }: { month: string; onMonth: (ymd: string) => void; selected: Set<string>; onToggle: (ymd: string) => void; today: string }) {
  const grid = monthGrid(month);
  return (
    <div data-testid="day-picker">
      <div className="mb-2 flex items-center justify-between gap-2">
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => onMonth(addMonthsYmd(month, -1))} aria-label="Previous month">
          <ChevronLeft size={16} />
        </button>
        <span className="text-sm font-bold" aria-live="polite">
          {monthLabel(month)}
        </span>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => onMonth(addMonthsYmd(month, 1))} aria-label="Next month">
          <ChevronRight size={16} />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-[0.65rem] font-semibold uppercase tracking-wide text-ink-3" aria-hidden>
        {WEEKDAYS.map(d => (
          <span key={d}>{d}</span>
        ))}
      </div>
      <div className="mt-1 grid grid-cols-7 gap-1">
        {grid.weeks.flat().map(d => {
          if (!d.startsWith(grid.month)) return <span key={d} aria-hidden />;
          const on = selected.has(d);
          return (
            <button
              key={d}
              type="button"
              aria-pressed={on}
              aria-label={formatYmdShort(d)}
              data-testid={`pick-${d}`}
              onClick={() => onToggle(d)}
              className={`rounded-lg border py-2 text-sm font-bold transition ${on ? 'border-accent bg-accent text-black' : 'border-line bg-bg hover:bg-bg-3'} ${d === today && !on ? 'text-accent' : ''}`}
            >
              {Number(d.slice(8))}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Put a preset on the days you choose. Mount it with `key={preset.id}`. `firstDay` is the day open on the Schedule page,
 * ticked to start with.
 */
export function ApplyPresetModal({ preset, firstDay, today, onClose, onApplied }: { preset: Preset; firstDay: string; today: string; onClose: () => void; onApplied: (firstDate: string) => void }) {
  const [days, setDays] = useState<string[]>([firstDay]);
  const [month, setMonth] = useState(firstDay);
  const [team, setTeam] = useState(preset.team);
  const [time, setTime] = useState(preset.startTime ?? '');
  const [applying, setApplying] = useState(false);

  const selected = new Set(days);
  const sorted = [...days].sort();

  function toggle(ymd: string) {
    if (!selected.has(ymd) && days.length >= MAX_APPLY_DAYS) return void toast.error(`You can choose up to ${MAX_APPLY_DAYS} days at a time.`);
    setDays(list => (list.includes(ymd) ? list.filter(d => d !== ymd) : [...list, ymd]));
  }

  /** Monday to Friday of the month on screen, from today on. */
  function pickWeekdays() {
    const grid = monthGrid(month);
    const wanted = grid.weeks.flatMap(w => w.slice(0, 5)).filter(d => d.startsWith(grid.month) && d >= today);
    setDays(list => [...new Set([...list, ...wanted])].sort().slice(0, MAX_APPLY_DAYS));
  }

  async function apply() {
    if (applying) return;
    if (days.length === 0) return void toast.error('Choose at least one day.');
    if (!team.trim()) return void toast.error('Enter the team this workout is for.');
    setApplying(true);
    try {
      const r = await apiFetch<{ sessions: TeamSession[]; skipped: string[] }>(`/api/presets/${preset.id}/apply`, {
        body: { dates: sorted, team: team.trim(), startTime: time || null },
      });
      const added = r.sessions.length;
      const skipped = r.skipped.length;
      if (added === 0) toast.message(skipped === 1 ? 'That day already has this workout, so nothing was added.' : 'Those days already have this workout, so nothing was added.');
      else toast.success(`Added to ${added} day${added === 1 ? '' : 's'}${skipped ? `. Skipped ${skipped} that already had it.` : ''}`);
      onApplied(r.sessions[0]?.date ?? sorted[0]);
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
      setApplying(false);
    }
  }

  return (
    <Modal open title="Apply preset" onClose={() => !applying && onClose()} wide>
      <div className="space-y-5">
        <div>
          <p className="font-bold">{preset.name}</p>
          <p className="text-sm text-ink-3">{describePreset(preset)}</p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Team" hint="Change it to use this workout for another team.">
            <input className="input" value={team} maxLength={60} onChange={e => setTeam(e.target.value)} data-testid="apply-team" />
          </Field>
          <Field label="Start time (optional)">
            <input className="input" type="time" value={time} onChange={e => setTime(e.target.value)} data-testid="apply-time" />
          </Field>
        </div>

        <div>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="label !mb-0">Days to add it to</span>
            <div className="flex gap-2">
              <button type="button" className="btn btn-ghost btn-sm" onClick={pickWeekdays}>
                Mon to Fri this month
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDays([])} disabled={days.length === 0}>
                Clear
              </button>
            </div>
          </div>
          <div className="rounded-xl border border-line p-3">
            <DayPicker month={month} onMonth={setMonth} selected={selected} onToggle={toggle} today={today} />
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5" data-testid="apply-days" aria-live="polite">
            {sorted.length === 0 ? <span className="text-sm text-ink-3">No days chosen yet. Tap days above.</span> : null}
            {sorted.map(d => (
              <span key={d} className="chip chip-accent">
                {formatYmdShort(d)}
                <button type="button" onClick={() => toggle(d)} aria-label={`Remove ${formatYmdShort(d)}`} className="ml-1 opacity-70 hover:opacity-100">
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
          <p className="mt-2 text-xs text-ink-3">A day that already has this workout for this team is skipped. You choose the coaches for each group on the workout itself, afterwards.</p>
        </div>

        <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={applying}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={apply} disabled={applying || days.length === 0} data-testid="apply-go">
            {applying ? <Spinner /> : null} Add to {days.length} day{days.length === 1 ? '' : 's'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
