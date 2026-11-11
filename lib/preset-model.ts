import { summarize, type SessionGroup } from '@/lib/session-summary';
import { formatTotal, type PlanNode } from '@/lib/timer/engine';
import type { SessionInput } from '@/lib/team-sessions';

// Isomorphic (no server-only imports): the server uses these rules to save and apply presets, and the Schedule page uses
// them to draw the preset list on the left. Pure on purpose, so every rule is tested without a database.

export interface PresetFolder {
  id: string;
  name: string;
}

/** A saved workout without a date: pick days and it becomes a real workout on each of them. */
export interface Preset {
  id: string;
  folderId: string | null;
  name: string;
  startTime: string | null;
  team: string;
  title: string;
  notes: string;
  plan: PlanNode[];
  /** Group names only: the coaches in charge change from day to day, so they are chosen on each workout. */
  groups: SessionGroup[];
  /** Place in its folder's list (0 first). Presets nobody has put in order yet all share 0 and fall back to A to Z. */
  position: number;
  createdAt: string;
  updatedAt: string;
}

export const MAX_APPLY_DAYS = 31;
export const MAX_PRESETS = 500;
export const MAX_FOLDERS = 100;

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();
const same = (a: string, b: string) => collapse(a).toLowerCase() === collapse(b).toLowerCase();

/** The name offered when a workout is saved as a preset, e.g. "Football · Lower body" (never longer than a preset name may be). */
export function defaultPresetName(w: { team: string; title: string }): string {
  const name = `${collapse(w.team)} · ${collapse(w.title)}`;
  return name.length <= 80 ? name : `${name.slice(0, 79).trimEnd()}…`;
}

/** Everything a preset keeps of a workout: all but the date, and with the groups' coaches left out. */
export function presetContent(w: { startTime: string | null; team: string; title: string; notes: string; plan: PlanNode[]; groups?: SessionGroup[] }) {
  return {
    startTime: w.startTime,
    team: w.team,
    title: w.title,
    notes: w.notes,
    plan: w.plan,
    groups: (w.groups ?? []).map(g => ({ id: g.id, name: g.name, coachIds: [] as string[] })),
  };
}

export interface ApplyOverrides {
  /** Apply it for a different team than the one saved with the preset. */
  team?: string;
  /** undefined = keep the preset's time; null = no time. */
  startTime?: string | null;
}

/** The workouts that applying a preset to these days creates: one per day, in date order, each day only once. */
export function sessionsFromPreset(p: Pick<Preset, 'startTime' | 'team' | 'title' | 'notes' | 'plan' | 'groups'>, dates: string[], over: ApplyOverrides = {}): SessionInput[] {
  const team = collapse(over.team ?? '') || p.team;
  const startTime = over.startTime === undefined ? p.startTime : over.startTime;
  return [...new Set(dates)].sort().map(date => ({
    date,
    startTime,
    team,
    title: p.title,
    notes: p.notes,
    plan: p.plan,
    groups: p.groups.map(g => ({ id: g.id, name: g.name, coachIds: [] })),
  }));
}

/**
 * Days that already hold this team's workout with this title. Applying a preset skips them, so pressing Apply twice
 * (or a double tap) can never double-book a day.
 */
export function duplicateDates(existing: Array<{ date: string; team: string; title: string }>, wanted: { team: string; title: string }, dates: string[]): Set<string> {
  const asked = new Set(dates);
  return new Set(existing.filter(e => asked.has(e.date) && same(e.team, wanted.team) && same(e.title, wanted.title)).map(e => e.date));
}

export interface PresetGroup {
  /** null = presets that are not in any folder */
  folder: PresetFolder | null;
  presets: Preset[];
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
/** The order people chose by dragging; presets nobody has moved yet keep A to Z among themselves. */
const byPlace = (a: Preset, b: Preset) => a.position - b.position || byName(a, b);

/**
 * Where a dragged preset lands: the folder's list with `moving` taken out and put back just before `beforeId`
 * (or at the very end when `beforeId` is null or no longer in the list).
 */
export function placeBefore(ids: string[], moving: string, beforeId: string | null): string[] {
  if (beforeId === moving && ids.includes(moving)) return [...ids]; // dropped on itself: stays where it is
  const rest = ids.filter(id => id !== moving);
  const at = beforeId === null ? -1 : rest.indexOf(beforeId);
  return at === -1 ? [...rest, moving] : [...rest.slice(0, at), moving, ...rest.slice(at)];
}

/** The same list with one entry moved a step up (-1) or down (1). Returns it unchanged at either end. */
export function stepInList(ids: string[], id: string, step: -1 | 1): string[] {
  const from = ids.indexOf(id);
  const to = from + step;
  if (from === -1 || to < 0 || to >= ids.length) return ids;
  const out = [...ids];
  [out[from], out[to]] = [out[to], out[from]];
  return out;
}

/** What the screen shows straight after a reorder, before the server has answered: these presets, in this folder, in this order. */
export function withOrder(presets: Preset[], folderId: string | null, ids: string[]): Preset[] {
  const place = new Map(ids.map((id, i) => [id, i]));
  return presets.map(p => (place.has(p.id) ? { ...p, folderId, position: place.get(p.id)! } : p));
}

/** The ids of one folder's presets in the order the list shows them (folderId null = presets in no folder). */
export function folderOrder(presets: Preset[], folderId: string | null): string[] {
  return presets
    .filter(p => p.folderId === folderId)
    .sort(byPlace)
    .map(p => p.id);
}

/**
 * The list the left panel draws: folders A to Z, each with its presets in the order the coaches arranged them (A to Z until
 * someone drags), then the presets that are in no folder. A search keeps the presets whose name, team or title match, and hides the folders left empty. Without one, empty
 * folders stay visible (a new folder has to be there to put things in).
 */
export function arrangePresets(folders: PresetFolder[], presets: Preset[], query = ''): PresetGroup[] {
  const q = collapse(query).toLowerCase();
  const matches = (p: Preset) => !q || [p.name, p.team, p.title].some(t => t.toLowerCase().includes(q));
  const shown = presets.filter(matches);
  const known = new Set(folders.map(f => f.id));
  const groups: PresetGroup[] = [...folders]
    .sort(byName)
    .map(folder => ({ folder, presets: shown.filter(p => p.folderId === folder.id).sort(byPlace) }))
    .filter(g => !q || g.presets.length > 0);
  const loose = shown.filter(p => p.folderId === null || !known.has(p.folderId)).sort(byPlace);
  if (loose.length > 0) groups.push({ folder: null, presets: loose });
  return groups;
}

/** One line about a preset for the list: "Football · 24 min · 8 exercises". */
export function describePreset(p: Pick<Preset, 'team' | 'title' | 'notes' | 'plan' | 'groups' | 'startTime'>): string {
  const s = summarize({ id: '', date: '', startTime: p.startTime, team: p.team, title: p.title, notes: p.notes, plan: p.plan, groups: p.groups });
  const parts = [p.team];
  if (s.totalSeconds) parts.push(`${formatTotal(s.totalSeconds)}${s.hasUntimed ? '+' : ''}`);
  if (s.exercises.length) parts.push(`${s.exercises.length} ${s.exercises.length === 1 ? 'exercise' : 'exercises'}`);
  return parts.join(' · ');
}
