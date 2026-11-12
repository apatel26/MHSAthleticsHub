'use client';
import { Check, Plus, Trash2, Users } from 'lucide-react';
import { uid } from '@/components/api';
import type { SessionGroup } from '@/lib/session-summary';

export interface Coach {
  id: string;
  name: string;
}

/** "Group A", "Group B"... the first letter not already used. */
function nextName(groups: SessionGroup[]): string {
  const used = new Set(groups.map(g => g.name.trim().toLowerCase()));
  for (let i = 0; i < 26; i++) {
    const name = `Group ${String.fromCharCode(65 + i)}`;
    if (!used.has(name.toLowerCase())) return name;
  }
  return `Group ${groups.length + 1}`;
}

/**
 * Splits a workout into named groups and picks the coach (or several coaches) in charge of each. Only those coaches get
 * the "Switch groups" alert from the Remote, and anyone can choose to hear only about workouts they are in charge of.
 */
export function GroupsEditor({ value, onChange, coaches }: { value: SessionGroup[]; onChange: (v: SessionGroup[]) => void; coaches: Coach[] }) {
  const set = (i: number, patch: Partial<SessionGroup>) => onChange(value.map((g, idx) => (idx === i ? { ...g, ...patch } : g)));
  const toggle = (i: number, id: string) => {
    const g = value[i];
    set(i, { coachIds: g.coachIds.includes(id) ? g.coachIds.filter(x => x !== id) : [...g.coachIds, id] });
  };

  return (
    <section className="rounded-xl border border-line bg-bg p-4" data-testid="groups-editor">
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <Users size={16} className="text-accent" />
        <h3 className="text-sm font-bold uppercase tracking-widest text-ink-3">Groups and coaches</h3>
        <span className="chip">Optional</span>
      </div>
      <p className="mb-3 text-sm text-ink-2">
        Split the workout into groups and choose the coach (or coaches) in charge of each. Only those coaches get the 1 minute warning and the Switch groups alert from the Remote.
      </p>

      <div className="space-y-3">
        {value.map((g, i) => {
          const former = g.coachIds.filter(id => !coaches.some(c => c.id === id));
          return (
            <div key={g.id} className="rounded-lg border border-line bg-bg-2 p-3" data-testid="group-row">
              <div className="flex gap-2">
                <input
                  className="input"
                  aria-label={`Name of group ${i + 1}`}
                  value={g.name}
                  maxLength={40}
                  placeholder="Group name, for example Group A"
                  onChange={e => set(i, { name: e.target.value })}
                />
                <button type="button" className="btn btn-danger btn-sm shrink-0" aria-label={`Remove ${g.name || 'this group'}`} onClick={() => onChange(value.filter((_, idx) => idx !== i))}>
                  <Trash2 size={14} />
                </button>
              </div>
              <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label={`Coaches in ${g.name || 'this group'}`}>
                {coaches.map(c => {
                  const on = g.coachIds.includes(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => toggle(i, c.id)}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-semibold transition ${on ? 'border-accent bg-accent-sub text-accent' : 'border-line hover:bg-bg-3'}`}
                    >
                      {on ? <Check size={14} /> : null}
                      {c.name}
                    </button>
                  );
                })}
                {former.map(id => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed
                    onClick={() => toggle(i, id)}
                    title="This person has been turned off or removed. Tap to take them out of the group."
                    className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-line px-3 py-1.5 text-sm font-semibold text-ink-3"
                  >
                    <Check size={14} /> Former coach
                  </button>
                ))}
              </div>
              <p className="mt-2 text-xs text-ink-3">
                {g.coachIds.length === 0 ? 'No coach chosen yet.' : `${g.coachIds.length} coach${g.coachIds.length === 1 ? '' : 'es'} in charge.`}
              </p>
            </div>
          );
        })}
      </div>

      {coaches.length === 0 ? <p className="mt-3 text-sm text-ink-3">Add people on the People page first, then you can put them in charge of a group.</p> : null}
      {value.length >= 12 ? null : (
        <button type="button" className="btn btn-ghost btn-sm mt-3" onClick={() => onChange([...value, { id: uid(), name: nextName(value), coachIds: [] }])}>
          <Plus size={14} /> Add a group
        </button>
      )}
    </section>
  );
}
