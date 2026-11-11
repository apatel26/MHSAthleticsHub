import { describe, expect, it } from 'vitest';
import {
  arrangePresets,
  defaultPresetName,
  describePreset,
  duplicateDates,
  folderOrder,
  placeBefore,
  presetContent,
  sessionsFromPreset,
  stepInList,
  withOrder,
  type Preset,
  type PresetFolder,
} from '@/lib/preset-model';
import type { PlanNode } from '@/lib/timer/engine';

const plan: PlanNode[] = [
  { type: 'block', id: 'b1', label: 'Squat', kind: 'work', seconds: 60, exercises: [{ name: 'Back squat', reps: '5x5', side: 'both' }] },
  { type: 'block', id: 'b2', label: 'Rest', kind: 'rest', seconds: 30 },
];

const preset = (over: Partial<Preset> = {}): Preset => ({
  id: 'p1',
  folderId: null,
  name: 'Football · Lower body',
  startTime: '15:30',
  team: 'Football',
  title: 'Lower body',
  notes: 'Bring straps',
  plan,
  groups: [{ id: 'g1', name: 'Group A', coachIds: [] }],
  position: 0,
  createdAt: '',
  updatedAt: '',
  ...over,
});
const folder = (id: string, name: string): PresetFolder => ({ id, name });

describe('defaultPresetName', () => {
  it('joins team and title, tidies spaces and respects the 80 character limit', () => {
    expect(defaultPresetName({ team: 'Football', title: 'Lower body' })).toBe('Football · Lower body');
    expect(defaultPresetName({ team: '  Varsity   Football ', title: ' Upper\nbody ' })).toBe('Varsity Football · Upper body');
    const long = defaultPresetName({ team: 'T'.repeat(60), title: 'x'.repeat(120) });
    expect(long.length).toBeLessThanOrEqual(80);
    expect(long.endsWith('…')).toBe(true);
  });
});

describe('presetContent', () => {
  it('keeps the workout but leaves out the date and the coaches of each group', () => {
    const c = presetContent({
      startTime: '15:30',
      team: 'Football',
      title: 'Lower body',
      notes: 'n',
      plan,
      groups: [{ id: 'g1', name: 'Group A', coachIds: ['coach-1', 'coach-2'] }],
    });
    expect(c.groups).toEqual([{ id: 'g1', name: 'Group A', coachIds: [] }]);
    expect(c.plan).toBe(plan);
    expect(c).not.toHaveProperty('date');
    expect(presetContent({ startTime: null, team: 't', title: 'x', notes: '', plan }).groups).toEqual([]);
  });
});

describe('sessionsFromPreset', () => {
  it('makes one workout per day, in date order, each day once', () => {
    const made = sessionsFromPreset(preset(), ['2026-11-20', '2026-11-18', '2026-11-20']);
    expect(made.map(m => m.date)).toEqual(['2026-11-18', '2026-11-20']);
    expect(made[0]).toMatchObject({ team: 'Football', title: 'Lower body', startTime: '15:30', notes: 'Bring straps' });
    expect(made[0].plan).toBe(plan);
  });

  it('can change the team and the time, or remove the time', () => {
    expect(sessionsFromPreset(preset(), ['2026-11-18'], { team: '  JV   Football ' })[0].team).toBe('JV Football');
    expect(sessionsFromPreset(preset(), ['2026-11-18'], { team: '   ' })[0].team).toBe('Football'); // blank = keep
    expect(sessionsFromPreset(preset(), ['2026-11-18'], { startTime: '07:00' })[0].startTime).toBe('07:00');
    expect(sessionsFromPreset(preset(), ['2026-11-18'], { startTime: null })[0].startTime).toBeNull();
    expect(sessionsFromPreset(preset(), ['2026-11-18'], {})[0].startTime).toBe('15:30');
  });

  it('gives every workout its own copy of the groups, with nobody in charge yet', () => {
    const made = sessionsFromPreset(preset({ groups: [{ id: 'g1', name: 'Group A', coachIds: ['stale'] }] }), ['2026-11-18', '2026-11-19']);
    expect(made[0].groups).toEqual([{ id: 'g1', name: 'Group A', coachIds: [] }]);
    expect(made[0].groups).not.toBe(made[1].groups);
    expect(made[0].groups[0]).not.toBe(made[1].groups[0]);
  });

  it('makes nothing for no days', () => {
    expect(sessionsFromPreset(preset(), [])).toEqual([]);
  });
});

describe('duplicateDates', () => {
  const existing = [
    { date: '2026-11-18', team: 'Football', title: 'Lower body' },
    { date: '2026-11-19', team: 'Football', title: 'Upper body' },
    { date: '2026-11-20', team: 'Volleyball', title: 'Lower body' },
    { date: '2026-11-25', team: 'Football', title: 'Lower body' },
  ];
  it('finds days that already hold this team and title, ignoring case and spacing', () => {
    const dup = duplicateDates(existing, { team: ' football ', title: 'LOWER  body' }, ['2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21']);
    expect([...dup]).toEqual(['2026-11-18']);
  });
  it('only looks at the days asked about', () => {
    expect(duplicateDates(existing, { team: 'Football', title: 'Lower body' }, ['2026-11-30']).size).toBe(0);
  });
});

describe('arrangePresets', () => {
  const folders = [folder('f2', 'Upper body'), folder('f1', 'lower body'), folder('f3', 'Empty')];
  const presets = [
    preset({ id: 'a', name: 'Zebra', folderId: 'f1' }),
    preset({ id: 'b', name: 'Alpha', folderId: 'f1', team: 'Volleyball', title: 'Legs' }),
    preset({ id: 'c', name: 'Pull day', folderId: 'f2' }),
    preset({ id: 'd', name: 'Loose one', folderId: null }),
    preset({ id: 'e', name: 'Orphan', folderId: 'gone' }),
  ];

  it('lists folders A to Z with their presets A to Z, then presets with no folder', () => {
    const g = arrangePresets(folders, presets);
    expect(g.map(x => x.folder?.name ?? null)).toEqual(['Empty', 'lower body', 'Upper body', null]);
    expect(g[1].presets.map(p => p.name)).toEqual(['Alpha', 'Zebra']);
    expect(g[3].presets.map(p => p.id).sort()).toEqual(['d', 'e']); // a preset whose folder is gone is shown as "no folder", never lost
  });

  it('keeps empty folders visible without a search, so a new folder can be filled', () => {
    expect(arrangePresets(folders, []).map(x => x.folder?.name)).toEqual(['Empty', 'lower body', 'Upper body']);
    expect(arrangePresets([], [])).toEqual([]);
  });

  it('searches name, team and title, and hides folders left empty', () => {
    const g = arrangePresets(folders, presets, '  volley ');
    expect(g).toHaveLength(1);
    expect(g[0].folder?.name).toBe('lower body');
    expect(g[0].presets.map(p => p.id)).toEqual(['b']);
    expect(arrangePresets(folders, presets, 'legs')[0].presets[0].id).toBe('b');
    expect(arrangePresets(folders, presets, 'nothing like this')).toEqual([]);
  });
});

describe('putting presets in order', () => {
  it('placeBefore drops a preset just before another, or at the end', () => {
    const list = ['a', 'b', 'c', 'd'];
    expect(placeBefore(list, 'd', 'b')).toEqual(['a', 'd', 'b', 'c']);
    expect(placeBefore(list, 'a', 'd')).toEqual(['b', 'c', 'a', 'd']);
    expect(placeBefore(list, 'a', null)).toEqual(['b', 'c', 'd', 'a']);
    expect(placeBefore(list, 'b', 'b')).toEqual(['a', 'b', 'c', 'd']); // before itself: unchanged
    expect(placeBefore(list, 'a', 'gone')).toEqual(['b', 'c', 'd', 'a']); // the neighbour vanished: goes to the end
    expect(placeBefore(['a'], 'x', 'a')).toEqual(['x', 'a']); // one that came from another folder joins the list
    expect(list).toEqual(['a', 'b', 'c', 'd']); // never changes its input
  });

  it('stepInList moves one place up or down, and stops at the ends', () => {
    const list = ['a', 'b', 'c'];
    expect(stepInList(list, 'b', -1)).toEqual(['b', 'a', 'c']);
    expect(stepInList(list, 'b', 1)).toEqual(['a', 'c', 'b']);
    expect(stepInList(list, 'a', -1)).toBe(list);
    expect(stepInList(list, 'c', 1)).toBe(list);
    expect(stepInList(list, 'nope', 1)).toBe(list);
  });

  it('withOrder numbers the chosen presets in that folder and leaves the others alone', () => {
    const all = [preset({ id: 'a', folderId: 'f1' }), preset({ id: 'b', folderId: 'f1' }), preset({ id: 'c', folderId: 'f2', position: 7 })];
    const out = withOrder(all, 'f1', ['b', 'c', 'a']); // c comes in from f2
    expect(out.map(p => [p.id, p.folderId, p.position])).toEqual([
      ['a', 'f1', 2],
      ['b', 'f1', 0],
      ['c', 'f1', 1],
    ]);
    expect(all[2].folderId).toBe('f2'); // the original list is untouched
  });

  it('arrangePresets follows the chosen order, and falls back to A to Z for presets nobody moved', () => {
    const folders = [folder('f1', 'Lower')];
    const arranged = (list: Preset[]) => arrangePresets(folders, list)[0].presets.map(p => p.id);
    const list = [
      preset({ id: 'a', name: 'Alpha', folderId: 'f1' }),
      preset({ id: 'b', name: 'Beta', folderId: 'f1' }),
      preset({ id: 'c', name: 'Charlie', folderId: 'f1' }),
    ];
    expect(arranged(list)).toEqual(['a', 'b', 'c']); // all 0: A to Z
    expect(arranged(withOrder(list, 'f1', ['c', 'a', 'b']))).toEqual(['c', 'a', 'b']);
    // a preset saved later goes to the end, even though its name sorts first
    expect(arranged([...withOrder(list, 'f1', ['c', 'a', 'b']), preset({ id: 'z', name: 'Aardvark', folderId: 'f1', position: 3 })])).toEqual(['c', 'a', 'b', 'z']);
    // the "no folder" list is ordered the same way
    const loose = withOrder([preset({ id: 'x', name: 'X' }), preset({ id: 'y', name: 'Y' })], null, ['y', 'x']);
    expect(arrangePresets([], loose)[0].presets.map(p => p.id)).toEqual(['y', 'x']);
  });

  it('folderOrder lists one folder in the order the panel shows it', () => {
    const list = [
      preset({ id: 'a', name: 'A', folderId: 'f1', position: 1 }),
      preset({ id: 'b', name: 'B', folderId: 'f1', position: 0 }),
      preset({ id: 'c', name: 'C', folderId: null }),
    ];
    expect(folderOrder(list, 'f1')).toEqual(['b', 'a']);
    expect(folderOrder(list, null)).toEqual(['c']);
    expect(folderOrder(list, 'nothing')).toEqual([]);
  });
});

describe('describePreset', () => {
  it('summarises the team, length and number of exercises', () => {
    expect(describePreset(preset())).toBe('Football · 1:30 min · 1 exercise');
  });
  it('copes with an empty plan', () => {
    expect(describePreset(preset({ plan: [] }))).toBe('Football');
  });
});
