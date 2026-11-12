'use client';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { BookmarkPlus, CalendarPlus, ChevronLeft, ChevronRight, Copy, Pencil, Plus, Trash2, Users } from 'lucide-react';
import { apiFetch, errorMessage } from '@/components/api';
import { EmptyState, Field, Modal, PageHeader, Spinner } from '@/components/ui';
import { PlanEditor, cleanPlan, newBlock, normalizePlan, planProblem } from '@/components/PlanEditor';
import { CoachesOnSiteModal } from '@/components/CoachesOnSiteModal';
import { SessionCard } from '@/components/SessionCard';
import { PresetsPanel } from '@/components/PresetsPanel';
import { SavePresetModal } from '@/components/PresetModals';
import { usePresets } from '@/components/usePresets';
import type { TvOption } from '@/components/StartOnTv';
import { addDaysYmd, formatYmdLong, isYmd, startOfWeekYmd } from '@/lib/time';
import { addMonthsYmd, monthGrid, monthLabel, weekLabel, type MonthGrid } from '@/lib/calendar';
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

type View = 'week' | 'month';
const VIEW_KEY = 'ath_schedule_view';

// The view a person picked is remembered in this browser. Storage can be blocked (private window), so the choice is also
// kept in memory: the switch always works, it just may not survive closing the tab.
let rememberedView: View | null = null;
const viewListeners = new Set<() => void>();
function currentView(): View {
  if (rememberedView) return rememberedView;
  try {
    return window.localStorage.getItem(VIEW_KEY) === 'month' ? 'month' : 'week';
  } catch {
    return 'week';
  }
}
function rememberView(next: View): void {
  rememberedView = next;
  try {
    window.localStorage.setItem(VIEW_KEY, next);
  } catch {
    /* not saved for next time, still works now */
  }
  viewListeners.forEach(notify => notify());
}
function watchView(notify: () => void): () => void {
  viewListeners.add(notify);
  return () => void viewListeners.delete(notify);
}

/** The days of workouts a view needs: the week, or the whole month grid (it includes the neighbouring days that share its first and last week). */
function rangeFor(view: View, ymd: string): { from: string; to: string } {
  if (view === 'week') {
    const start = startOfWeekYmd(ymd);
    return { from: start, to: addDaysYmd(start, 6) };
  }
  const weeks = monthGrid(ymd).weeks;
  return { from: weeks[0][0], to: weeks[weeks.length - 1][6] };
}

/**
 * The month at a glance. Each day shows its workouts (team names on a wide screen, dots on a phone); pressing a day picks it,
 * and that day's workouts open below, exactly as in the week view.
 */
function MonthView({ grid, date, today, byDate, onPick }: { grid: MonthGrid; date: string; today: string; byDate: Map<string, TeamSession[]>; onPick: (ymd: string) => void }) {
  return (
    <div data-testid="month-grid">
      <div className="mb-1.5 grid grid-cols-7 gap-1.5 text-center" aria-hidden>
        {grid.weeks[0].map(d => (
          <span key={d} className="text-[0.7rem] font-semibold uppercase tracking-wide text-ink-3">
            {dayParts(d).dow}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1.5">
        {grid.weeks.flat().map(d => {
          const list = byDate.get(d) ?? [];
          const n = list.length;
          const active = d === date;
          const inMonth = d.startsWith(grid.month);
          return (
            <button
              key={d}
              type="button"
              onClick={() => onPick(d)}
              aria-pressed={active}
              aria-label={`${formatYmdLong(d)}, ${n} workout${n === 1 ? '' : 's'}`}
              data-testid={`day-${d}`}
              className={`flex min-h-[3.25rem] min-w-0 flex-col items-center rounded-xl border px-1 py-1.5 transition sm:min-h-[5.75rem] sm:items-stretch sm:px-1.5 ${
                active ? 'border-accent bg-accent-sub text-accent' : 'border-line bg-bg hover:bg-bg-3'
              } ${inMonth ? '' : 'opacity-50'}`}
            >
              <span className={`text-sm font-extrabold sm:text-base ${d === today && !active ? 'text-accent' : ''}`}>{dayParts(d).day}</span>
              <span className="mt-0.5 flex h-2 items-center gap-0.5 sm:hidden" aria-hidden>
                {Array.from({ length: Math.min(n, 4) }).map((_, i) => (
                  <i key={i} className="block h-1.5 w-1.5 rounded-full" style={{ background: 'var(--accent)' }} />
                ))}
              </span>
              <span className="mt-1 hidden min-w-0 flex-col gap-0.5 sm:flex" aria-hidden>
                {list.slice(0, 2).map(s => (
                  <span key={s.id} className="truncate rounded bg-bg-3 px-1 text-left text-[0.65rem] font-semibold leading-4 text-ink-2" title={`${s.team}: ${s.title}`}>
                    {s.team}
                  </span>
                ))}
                {n > 2 ? <span className="px-1 text-left text-[0.65rem] font-semibold text-ink-3">+{n - 2} more</span> : null}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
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
  const view = useSyncExternalStore(watchView, currentView, () => 'week' as View); // the server always draws the week
  const [sessions, setSessions] = useState<TeamSession[]>(initialSessions);
  const [loading, setLoading] = useState(false);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [saving, setSaving] = useState(false);
  const [copyOpen, setCopyOpen] = useState(false);
  const [copyFrom, setCopyFrom] = useState('');
  const [copying, setCopying] = useState(false);
  const presets = usePresets();
  const [saveFrom, setSaveFrom] = useState<TeamSession | null>(null);
  const [coachesFor, setCoachesFor] = useState<TeamSession | null>(null);

  const weekStart = startOfWeekYmd(date);
  const { from, to } = rangeFor(view, date);
  const loadedKey = useRef(`${rangeFor('week', today).from}|${rangeFor('week', today).to}`);
  const requestId = useRef(0);

  const load = useCallback(async (rangeFrom: string, rangeTo: string) => {
    const id = ++requestId.current;
    setLoading(true);
    try {
      const r = await apiFetch<{ sessions: TeamSession[] }>(`/api/sessions?from=${rangeFrom}&to=${rangeTo}`);
      if (id !== requestId.current) return; // a newer request superseded this one
      setSessions(r.sessions);
      loadedKey.current = `${rangeFrom}|${rangeTo}`;
    } catch (e) {
      if (id === requestId.current) toast.error(errorMessage(e));
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, []);

  // Whenever the days on screen change (another week or month, or the other view), fetch them.
  useEffect(() => {
    if (`${from}|${to}` !== loadedKey.current) void load(from, to);
  }, [from, to, load]);

  /** Fetches the days the screen shows for `day` again (after saving, deleting or copying). */
  const reload = (day: string = date) => {
    const r = rangeFor(view, day);
    return load(r.from, r.to);
  };

  const step = (direction: -1 | 1) => setDate(view === 'week' ? addDaysYmd(date, 7 * direction) : addMonthsYmd(date, direction));

  const days = Array.from({ length: 7 }, (_, i) => addDaysYmd(weekStart, i));
  const grid = view === 'month' ? monthGrid(date) : null;
  const byDate = new Map<string, TeamSession[]>();
  for (const s of sessions) byDate.set(s.date, [...(byDate.get(s.date) ?? []), s]);
  const daySessions = byDate.get(date) ?? [];
  const teams = Array.from(new Set(sessions.map(s => s.team))).sort();
  const countFor = (d: string) => byDate.get(d)?.length ?? 0;

  async function save() {
    if (!editor || saving) return;
    const plan = cleanPlan(editor.plan);
    if (!editor.team.trim()) return void toast.error('Enter the team this workout is for.');
    if (!editor.title.trim()) return void toast.error('Give the workout a title.');
    if (!isYmd(editor.date)) return void toast.error('Choose a valid date.');
    const problem = planProblem(plan);
    if (problem) return void toast.error(problem);

    setSaving(true);
    try {
      const body = {
        date: editor.date,
        startTime: editor.startTime || null,
        team: editor.team.trim(),
        title: editor.title.trim(),
        notes: editor.notes.trim(),
        plan,
        // Coaches and groups are changed with the Coaches on Site button, not here. Editing a workout leaves them exactly as
        // they are (so it cannot undo someone else's change); a new workout (a duplicate keeps its groups) starts with them.
        ...(editor.id ? {} : { groups: editor.groups }),
      };
      if (editor.id) await apiFetch(`/api/sessions/${editor.id}`, { method: 'PUT', body });
      else await apiFetch('/api/sessions', { body });
      toast.success(editor.id ? 'Workout updated' : 'Workout added');
      const savedDate = editor.date;
      setEditor(null);
      setDate(savedDate);
      await reload(savedDate);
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
      await reload();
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
      await reload();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setCopying(false);
    }
  }

  /** A preset was just put on some days: show the first of them, with the new workouts in it. */
  async function presetApplied(firstDate: string) {
    setDate(firstDate);
    await reload(firstDate);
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

      <div className="lg:grid lg:grid-cols-[19rem_minmax(0,1fr)] lg:items-start lg:gap-6">
      <div className="mb-6 lg:mb-0">
        <PresetsPanel data={presets} date={date} today={today} onApplied={presetApplied} />
      </div>
      <div className="min-w-0">
      <div className="card mb-6 p-3">
        {/* Phone: two tidy rows (view + arrows, then the range and the date box). From "sm" up it is one row. */}
        <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
          <div className="flex items-center justify-between gap-2 sm:justify-start">
            <div role="group" aria-label="Calendar view" className="inline-flex rounded-xl border border-line bg-bg p-0.5">
              {(['week', 'month'] as const).map(v => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={view === v}
                  data-testid={`view-${v}`}
                  onClick={() => rememberView(v)}
                  className={`rounded-[0.6rem] px-3 py-1 text-sm font-semibold transition ${view === v ? 'bg-accent-sub text-accent' : 'text-ink-2 hover:bg-bg-3'}`}
                >
                  {v === 'week' ? 'Week' : 'Month'}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1.5">
              <button className="btn btn-ghost btn-sm" onClick={() => step(-1)} aria-label={`Previous ${view}`}>
                <ChevronLeft size={16} />
              </button>
              <button className="btn btn-ghost btn-sm" onClick={() => setDate(today)}>
                Today
              </button>
              <button className="btn btn-ghost btn-sm" onClick={() => step(1)} aria-label={`Next ${view}`}>
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
          <div className="flex min-w-0 items-center justify-between gap-2 sm:flex-1">
            <span className="min-w-0 whitespace-nowrap text-base font-bold" aria-live="polite" data-testid="range-label">
              {view === 'month' ? monthLabel(date) : weekLabel(weekStart)}
            </span>
            <input
              type="date"
              className="input !w-auto shrink-0"
              value={date}
              aria-label="Jump to date"
              onChange={e => isYmd(e.target.value) && setDate(e.target.value)}
            />
          </div>
        </div>
        {grid ? (
          <MonthView grid={grid} date={date} today={today} byDate={byDate} onPick={setDate} />
        ) : (
        <div className="grid grid-cols-7 gap-1.5" data-testid="week-grid">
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
        )}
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
                  <button className="btn btn-ghost btn-sm" onClick={() => setSaveFrom(s)} aria-label="Save as preset" title="Save as a preset you can reuse on other days" data-testid="save-as-preset">
                    <BookmarkPlus size={14} /> Preset
                  </button>
                  <button className="btn btn-ghost btn-sm" onClick={() => setCoachesFor(s)} title="Choose the coaches in charge of each group" data-testid="coaches-on-site">
                    <Users size={14} /> Coaches on Site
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
      </div>
      </div>

      {saveFrom ? <SavePresetModal key={saveFrom.id} session={saveFrom} folders={presets.folders} onClose={() => setSaveFrom(null)} onSaved={() => void presets.reload()} /> : null}

      {coachesFor ? <CoachesOnSiteModal key={coachesFor.id} session={coachesFor} coaches={coaches} onClose={() => setCoachesFor(null)} onSaved={() => void reload()} /> : null}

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

            <p className="text-sm text-ink-3" data-testid="coaches-hint">
              Coaches and groups are set with the <strong className="text-ink-2">Coaches on Site</strong> button on the workout, once it is saved.
            </p>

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
