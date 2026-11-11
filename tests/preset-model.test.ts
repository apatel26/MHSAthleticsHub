import { describe, expect, it } from 'vitest';
import { arrangePresets, defaultPresetName, describePreset, duplicateDates, presetContent, sessionsFromPreset, type Preset, type PresetFolder } from '@/lib/preset-model';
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

describe('describePreset', () => {
  it('summarises the team, length and number of exercises', () => {
    expect(describePreset(preset())).toBe('Football · 1:30 min · 1 exercise');
  });
  it('copes with an empty plan', () => {
    expect(describePreset(preset({ plan: [] }))).toBe('Football');
  });
});
