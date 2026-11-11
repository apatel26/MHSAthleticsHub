'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { CalendarPlus, ChevronLeft, ChevronRight, Copy, Pencil, Plus, Trash2 } from 'lucide-react';
import { apiFetch, errorMessage } from '@/components/api';
import { EmptyState, Field, Modal, PageHeader, Spinner } from '@/components/ui';
import { PlanEditor, cleanPlan, newBlock, normalizePlan, planProblem } from '@/components/PlanEditor';
import { GroupsEditor } from '@/components/GroupsEditor';
import { SessionCard } from '@/components/SessionCard';
import type { TvOption } from '@/components/StartOnTv';
import { addDaysYmd, formatYmdLong, isYmd, startOfWeekYmd } from '@/lib/time';
import { summarize, type SessionGroup } from '@/lib/session-summary';
import type { PlanNode } from '@/lib/timer/engine';
import type { TeamSession } from '@/lib/team-sessions';

interface EditorState {
  id: string | null;
  date: string;
  startTime: string;
  team: string;
  title: string;
  notes: string;
  plan: PlanNode[];
  groups: SessionGroup[];
}

const blank = (date: string): EditorState => ({ id: null, date, startTime: '', team: '', title: '', notes: '', plan: [newBlock('work')], groups: [] });
const fromSession = (s: TeamSession, asCopy: boolean): EditorState => ({
  id: asCopy ? null : s.id,
  date: s.date,
  startTime: s.startTime ?? '',
  team: s.team,
  title: asCopy ? `${s.title} (copy)` : s.title,
  notes: s.notes,
  plan: normalizePlan(s.plan),
  groups: (s.groups ?? []).map(g => ({ ...g, coachIds: [...g.coachIds] })),
});

function dayParts(ymd: string): { dow: string; day: number } {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return { dow: dt.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }), day: d };
}

/** Everyone who has an account; only the active ones can be put in charge of a group. */
export interface Person {
  id: string;
  name: string;
  active: boolean;
}

export function ScheduleClient({ today, initialSessions, tvs, people }: { today: string; initialSessions: TeamSession[]; tvs: TvOption[]; people: Person[] }) {
  const coaches = people.filter(p => p.active).map(p => ({ id: p.id, name: p.name }));
  const coachNames = Object.fromEntries(people.map(p => [p.id, p.name]));
  const [date, setDate] = useState(today);
  const [week, setWeek] = useState<TeamSession[]>(initialSessions);
  const [loading, setLoading] = useState(false);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [saving, setSaving] = useState(false);
  const [copyOpen, setCopyOpen] = useState(false);
  const [copyFrom, setCopyFrom] = useState('');
  const [copying, setCopying] = useState(false);

  const weekStart = startOfWeekYmd(date);
  const loadedFor = useRef(startOfWeekYmd(today));
  const requestId = useRef(0);

  const loadWeek = useCallback(async (start: string) => {
    const id = ++requestId.current;
    setLoading(true);
    try {
      const r = await apiFetch<{ sessions: TeamSession[] }>(`/api/sessions?from=${start}&to=${addDaysYmd(start, 6)}`);
      if (id !== requestId.current) return; // a newer request superseded this one
      setWeek(r.sessions);
      loadedFor.current = start;
    } catch (e) {
      if (id === requestId.current) toast.error(errorMessage(e));
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (weekStart !== loadedFor.current) void loadWeek(weekStart);
  }, [weekStart, loadWeek]);

  const days = Array.from({ length: 7 }, (_, i) => addDaysYmd(weekStart, i));
  const daySessions = week.filter(s => s.date === date);
  const teams = Array.from(new Set(week.map(s => s.team))).sort();
  const countFor = (d: string) => week.filter(s => s.date === d).length;

  async function save() {
    if (!editor || saving) return;
    const plan = cleanPlan(editor.plan);
    if (!editor.team.trim()) return void toast.error('Enter the team this workout is for.');
    if (!editor.title.trim()) return void toast.error('Give the workout a title.');
    if (!isYmd(editor.date)) return void toast.error('Choose a valid date.');
    const problem = planProblem(plan);
    if (problem) return void toast.error(problem);
    const groups = editor.groups.map(g => ({ ...g, name: g.name.trim() }));
    if (groups.some(g => !g.name)) return void toast.error('Give each group a name, or remove it.');
    if (new Set(groups.map(g => g.name.toLowerCase())).size !== groups.length) return void toast.error('Give each group a different name.');

    setSaving(true);
    try {
      const body = {
        date: editor.date,
        startTime: editor.startTime || null,
        team: editor.team.trim(),
        title: editor.title.trim(),
        notes: editor.notes.trim(),
        plan,
        groups,
      };
      if (editor.id) await apiFetch(`/api/sessions/${editor.id}`, { method: 'PUT', body });
      else await apiFetch('/api/sessions', { body });
      toast.success(editor.id ? 'Workout updated' : 'Workout added');
      const savedDate = editor.date;
      setEditor(null);
      setDate(savedDate);
      await loadWeek(startOfWeekYmd(savedDate));
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  async function remove(s: TeamSession) {
    if (!window.confirm(`Delete "${s.team}: ${s.title}"? This cannot be undone.`)) return;
    try {
      await apiFetch(`/api/sessions/${s.id}`, { method: 'DELETE' });
      toast.success('Workout deleted');
      await loadWeek(weekStart);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }

  async function copyDay() {
    if (copying) return;
    if (!isYmd(copyFrom)) return void toast.error('Choose the day to copy from.');
    setCopying(true);
    try {
      const r = await apiFetch<{ sessions: TeamSession[] }>('/api/sessions/copy', { body: { from: copyFrom, to: date } });
      toast.success(`Copied ${r.sessions.length} workout${r.sessions.length === 1 ? '' : 's'} to ${formatYmdLong(date)}`);
      setCopyOpen(false);
      await loadWeek(weekStart);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setCopying(false);
    }
  }

  const set = (patch: Partial<EditorState>) => setEditor(e => (e ? { ...e, ...patch } : e));

  return (
    <>
      <PageHeader
        title="Schedule"
        subtitle="Enter each team's workout for the day. It shows on the TV and goes in the morning email."
        actions={
          <>
            <button
              className="btn btn-ghost"
              onClick={() => {
                setCopyFrom(addDaysYmd(date, -7));
                setCopyOpen(true);
              }}
            >
              <Copy size={16} /> Copy a day here
            </button>
            <button className="btn btn-primary" onClick={() => setEditor(blank(date))}>
              <Plus size={16} /> Add workout
            </button>
          </>
        }
      />

      <div className="card mb-6 p-3">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button className="btn btn-ghost btn-sm" onClick={() => setDate(addDaysYmd(date, -7))} aria-label="Previous week">
              <ChevronLeft size={16} />
            </button>
            <button className="btn btn-ghost btn-sm" onClick={() => setDate(today)}>
              Today
            </button>
            <button className="btn btn-ghost btn-sm" onClick={() => setDate(addDaysYmd(date, 7))} aria-label="Next week">
              <ChevronRight size={16} />
            </button>
          </div>
          <input
            type="date"
            className="input !w-auto"
            value={date}
            aria-label="Jump to date"
            onChange={e => isYmd(e.target.value) && setDate(e.target.value)}
          />
        </div>
        <div className="grid grid-cols-7 gap-1.5">
          {days.map(d => {
            const { dow, day } = dayParts(d);
            const n = countFor(d);
            const active = d === date;
            return (
              <button
                key={d}
                onClick={() => setDate(d)}
                aria-pressed={active}
                aria-label={`${formatYmdLong(d)}, ${n} workout${n === 1 ? '' : 's'}`}
                className={`flex flex-col items-center rounded-xl border px-1 py-2 transition ${
                  active ? 'border-accent bg-accent-sub text-accent' : 'border-line bg-bg hover:bg-bg-3'
                }`}
              >
                <span className="text-[0.7rem] font-semibold uppercase tracking-wide text-ink-3">{dow}</span>
                <span className={`text-lg font-extrabold ${d === today && !active ? 'text-accent' : ''}`}>{day}</span>
                <span className="mt-0.5 flex h-2 items-center gap-0.5" aria-hidden>
                  {Array.from({ length: Math.min(n, 4) }).map((_, i) => (
                    <i key={i} className="block h-1.5 w-1.5 rounded-full" style={{ background: 'var(--accent)' }} />
                  ))}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <h2 className="mb-3 flex items-center gap-2 text-lg font-bold">
        {formatYmdLong(date)} {loading ? <Spinner className="text-ink-3" /> : null}
      </h2>

      {loading && daySessions.length === 0 ? null : daySessions.length === 0 ? (
        <EmptyState
          title="No workouts on this day"
          body="Add a workout for each team that trains today, or copy an earlier day and tweak it."
          action={
            <button className="btn btn-primary" onClick={() => setEditor(blank(date))}>
              <CalendarPlus size={16} /> Add workout
            </button>
          }
        />
      ) : (
        <div className="grid gap-4">
          {daySessions.map(s => (
            <SessionCard
              key={s.id}
              s={summarize(s)}
              coaches={coachNames}
              tvs={tvs}
              actions={
                <>
                  <button className="btn btn-ghost btn-sm" onClick={() => setEditor(fromSession(s, false))} aria-label="Edit">
                    <Pencil size={14} /> Edit
                  </button>
                  <button className="btn btn-ghost btn-sm" onClick={() => setEditor(fromSession(s, true))} aria-label="Duplicate" title="Duplicate">
                    <Copy size={14} />
                  </button>
                  <button className="btn btn-danger btn-sm" onClick={() => remove(s)} aria-label="Delete">
                    <Trash2 size={14} />
                  </button>
                </>
              }
            />
          ))}
        </div>
      )}

      <Modal open={editor !== null} title={editor?.id ? 'Edit workout' : 'New workout'} onClose={() => !saving && setEditor(null)} wide>
        {editor ? (
          <form
            className="space-y-5"
            onSubmit={e => {
              e.preventDefault();
              void save();
            }}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Team" hint="Type any team name, such as Varsity Football or Volleyball.">
                <input className="input" list="team-suggestions" value={editor.team} maxLength={60} onChange={e => set({ team: e.target.value })} autoFocus required />
                <datalist id="team-suggestions">
                  {teams.map(t => (
                    <option key={t} value={t} />
                  ))}
                </datalist>
              </Field>
              <Field label="Title">
                <input className="input" value={editor.title} maxLength={120} placeholder="e.g. Lower body strength" onChange={e => set({ title: e.target.value })} required />
              </Field>
              <Field label="Date">
                <input className="input" type="date" value={editor.date} onChange={e => set({ date: e.target.value })} required />
              </Field>
              <Field label="Start time (optional)">
                <input className="input" type="time" value={editor.startTime} onChange={e => set({ startTime: e.target.value })} />
              </Field>
            </div>
            <Field label="Notes for coaches (optional)">
              <textarea className="input min-h-[4.5rem]" value={editor.notes} maxLength={2000} onChange={e => set({ notes: e.target.value })} />
            </Field>

            <GroupsEditor value={editor.groups} onChange={groups => set({ groups })} coaches={coaches} />

            <PlanEditor value={editor.plan} onChange={plan => set({ plan })} />

            <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
              <button type="button" className="btn btn-ghost" onClick={() => setEditor(null)} disabled={saving}>
                Cancel
              </button>
              <button className="btn btn-primary" disabled={saving}>
                {saving ? <Spinner /> : null} {editor.id ? 'Save changes' : 'Add workout'}
              </button>
            </div>
          </form>
        ) : null}
      </Modal>

      <Modal open={copyOpen} title="Copy a day" onClose={() => !copying && setCopyOpen(false)}>
        <p className="mb-4 text-sm text-ink-2">
          Copies every team&apos;s workout from another day onto <strong className="text-ink">{formatYmdLong(date)}</strong>. You can edit them afterwards.
        </p>
        <Field label="Copy from">
          <input className="input" type="date" value={copyFrom} onChange={e => setCopyFrom(e.target.value)} />
        </Field>
        <div className="mt-5 flex justify-end gap-2">
          <button className="btn btn-ghost" onClick={() => setCopyOpen(false)} disabled={copying}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={copyDay} disabled={copying}>
            {copying ? <Spinner /> : <Copy size={16} />} Copy
          </button>
        </div>
      </Modal>
    </>
  );
}
