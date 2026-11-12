'use client';
import { useState } from 'react';
import { toast } from 'sonner';
import { BookmarkPlus, Trash2 } from 'lucide-react';
import { apiFetch, errorMessage, uid } from '@/components/api';
import { GroupsEditor, type Coach } from '@/components/GroupsEditor';
import { Modal, Spinner } from '@/components/ui';
import { useGroupPresets } from '@/components/useGroupPresets';
import { describeGroups, findByName, groupsFromPreset, groupsProblem, type GroupPreset } from '@/lib/group-preset-model';
import { formatYmdLong } from '@/lib/time';
import type { SessionGroup } from '@/lib/session-summary';
import type { TeamSession } from '@/lib/team-sessions';

/**
 * "Coaches on Site" for one workout. On the right: the groups and the coaches in charge of each, saved onto the workout with
 * Save changes (no preset needed). On the left: saved coach presets, which fill in the groups in one tap. "Save as preset"
 * keeps the current groups for other days; it never saves the workout. Mount it with `key={session.id}`.
 */
export function CoachesOnSiteModal({ session, coaches, onClose, onSaved }: { session: TeamSession; coaches: Coach[]; onClose: () => void; onSaved: () => void }) {
  const library = useGroupPresets();
  const [groups, setGroups] = useState<SessionGroup[]>(() => session.groups.map(g => ({ ...g, coachIds: [...g.coachIds] })));
  const [saving, setSaving] = useState(false); // saving the workout's groups
  const [busy, setBusy] = useState(false); // saving or deleting a preset
  const [naming, setNaming] = useState<string | null>(null); // the preset name being typed; null while that box is closed
  const working = saving || busy;
  const existing = naming === null ? undefined : findByName(library.presets, naming);

  const cleaned = () => groups.map(g => ({ ...g, name: g.name.trim() }));

  /** Fills the groups in from a preset. Nothing is saved until Save changes. */
  function apply(p: GroupPreset) {
    const r = groupsFromPreset(p, new Set(coaches.map(c => c.id)), uid);
    setGroups(r.groups);
    const left = r.dropped ? ` ${r.dropped} ${r.dropped === 1 ? 'coach who is' : 'coaches who are'} no longer active ${r.dropped === 1 ? 'was' : 'were'} left out.` : '';
    toast.success(`Applied “${p.name}”. Press Save changes to keep it on this workout.${left}`);
  }

  async function saveGroups() {
    if (working) return;
    const problem = groupsProblem(groups);
    if (problem) return void toast.error(problem);
    setSaving(true);
    try {
      await apiFetch(`/api/sessions/${session.id}/groups`, { method: 'PUT', body: { groups: cleaned() } });
      toast.success(groups.length ? 'Coaches on Site saved' : 'Groups taken off this workout');
      onSaved();
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
      setSaving(false);
    }
  }

  async function savePreset() {
    if (working || naming === null) return;
    const name = naming.trim();
    if (!name) return void toast.error('Give the preset a name.');
    if (groups.length === 0) return void toast.error('Add at least one group first.');
    const problem = groupsProblem(groups);
    if (problem) return void toast.error(problem);
    const old = findByName(library.presets, name);
    if (old && !window.confirm(`Replace the coach preset “${old.name}” with these groups?`)) return;
    setBusy(true);
    try {
      if (old) await apiFetch(`/api/group-presets/${old.id}`, { method: 'PATCH', body: { groups: cleaned() } });
      else await apiFetch('/api/group-presets', { body: { name, groups: cleaned() } });
      toast.success(old ? 'Preset replaced.' : 'Saved as a preset. It is on the left now.');
      setNaming(null);
      await library.reload();
    } catch (e) {
      toast.error(errorMessage(e));
      void library.reload(); // so the left side always tells the truth (for example after another coach deleted it)
    } finally {
      setBusy(false);
    }
  }

  async function removePreset(p: GroupPreset) {
    if (working || !window.confirm(`Delete the coach preset “${p.name}”? Workouts that already use it keep their coaches.`)) return;
    setBusy(true);
    try {
      await apiFetch(`/api/group-presets/${p.id}`, { method: 'DELETE' });
      toast.success('Preset deleted');
      await library.reload();
    } catch (e) {
      toast.error(errorMessage(e));
      void library.reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open title="Coaches on Site" onClose={() => !working && onClose()} wide>
      <p className="mb-4 text-sm text-ink-2">
        Choose the coaches in charge of each group for <strong className="text-ink">{session.team}: {session.title}</strong> on {formatYmdLong(session.date)}. Pick a coach preset on the left to fill it in for you, or set it up by hand.
      </p>

      <div className="grid gap-5 md:grid-cols-[16rem_minmax(0,1fr)]">
        <aside className="min-w-0" data-testid="group-presets">
          <h3 className="mb-2 text-sm font-bold uppercase tracking-widest text-ink-3">Coach presets</h3>
          {library.status === 'loading' ? (
            <div className="flex items-center gap-2 text-sm text-ink-3">
              <Spinner /> Loading…
            </div>
          ) : library.status === 'not-ready' ? (
            <p className="rounded-lg border border-line bg-bg p-3 text-sm text-ink-2" data-testid="group-presets-not-ready">
              Saving coach presets needs one small database update first. You can still choose the coaches and keep them on this workout with Save changes.
            </p>
          ) : library.status === 'error' ? (
            <div className="space-y-2 text-sm">
              <p className="text-danger">{library.message}</p>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void library.reload()}>
                Try again
              </button>
            </div>
          ) : library.presets.length === 0 ? (
            <p className="rounded-lg border border-line bg-bg p-3 text-sm text-ink-2" data-testid="group-presets-empty">
              No coach presets yet. Set up the groups on the right, then press Save as preset to keep them for other days. You never have to use one.
            </p>
          ) : (
            <ul className="max-h-60 space-y-2 overflow-y-auto md:max-h-[26rem]">
              {library.presets.map(p => (
                <li key={p.id} className="rounded-lg border border-line bg-bg-2 p-3" data-testid="group-preset">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate font-bold" data-testid="group-preset-name-text">
                        {p.name}
                      </div>
                      <div className="text-xs text-ink-3">{describeGroups(p.groups)}</div>
                    </div>
                    <button type="button" className="btn btn-ghost btn-sm shrink-0" aria-label={`Delete ${p.name}`} onClick={() => void removePreset(p)} disabled={working}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                  <button type="button" className="btn btn-primary btn-sm mt-2 w-full" onClick={() => apply(p)} disabled={working} data-testid="group-preset-apply" aria-label={`Apply ${p.name}`}>
                    Apply
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>

        <div className="min-w-0">
          <GroupsEditor value={groups} onChange={setGroups} coaches={coaches} />

          {naming !== null ? (
            <div className="mt-4 rounded-xl border border-line bg-bg p-3" data-testid="group-preset-form">
              <label className="mb-1 block text-sm font-semibold" htmlFor="group-preset-name">
                Preset name
              </label>
              <div className="flex flex-wrap gap-2">
                <input
                  id="group-preset-name"
                  className="input min-w-0 flex-1"
                  value={naming}
                  maxLength={60}
                  placeholder="e.g. Varsity football staff"
                  autoFocus
                  onChange={e => setNaming(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void savePreset();
                    }
                  }}
                  data-testid="group-preset-name"
                />
                <button type="button" className="btn btn-primary" onClick={() => void savePreset()} disabled={working} data-testid="group-preset-save">
                  {busy ? <Spinner /> : null} {existing ? 'Replace preset' : 'Save preset'}
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => setNaming(null)} disabled={working}>
                  Cancel
                </button>
              </div>
              <p className="mt-1.5 text-xs text-ink-3">
                {existing
                  ? `There is already a preset called “${existing.name}”. Saving will replace its groups with these.`
                  : 'Keeps these groups and coaches so you can apply them to other workouts. The workout itself is saved with Save changes.'}
              </p>
            </div>
          ) : null}
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4">
        {naming === null ? (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => setNaming('')}
            disabled={working || library.status === 'not-ready'}
            title={library.status === 'not-ready' ? 'Needs the database update first' : 'Keep these groups and coaches to use again on other workouts'}
            data-testid="open-save-group-preset"
          >
            <BookmarkPlus size={16} /> Save as preset
          </button>
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={working}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void saveGroups()} disabled={working} data-testid="coaches-save">
            {saving ? <Spinner /> : null} Save changes
          </button>
        </div>
      </div>
    </Modal>
  );
}
