import { describe, expect, it } from 'vitest';
import {
  collapseName,
  countCoaches,
  describeGroups,
  findByName,
  groupsFromPreset,
  groupsProblem,
  sameName,
  sortGroupPresets,
  type GroupPreset,
} from '@/lib/group-preset-model';
import { groupPresetCreateSchema, groupPresetUpdateSchema, groupsUpdateSchema, sessionInputSchema, sessionUpdateSchema } from '@/lib/schemas';

const C1 = '11111111-1111-4111-8111-111111111111';
const C2 = '22222222-2222-4222-8222-222222222222';
const C3 = '33333333-3333-4333-8333-333333333333';

const preset = (id: string, name: string, groups: GroupPreset['groups'] = []): GroupPreset => ({ id, name, groups, createdAt: '', updatedAt: '' });

describe('coach preset names', () => {
  it('treat capitals and extra spaces as the same name', () => {
    expect(collapseName('  Football   staff ')).toBe('Football staff');
    expect(sameName('Football staff', '  football   STAFF')).toBe(true);
    expect(sameName('Football staff', 'Football coaches')).toBe(false);
  });

  it('find a preset by name, other than the one being renamed', () => {
    const list = [preset('a', 'Football staff'), preset('b', 'Volleyball')];
    expect(findByName(list, 'football  staff')?.id).toBe('a');
    expect(findByName(list, 'Football staff', 'a')).toBeUndefined();
    expect(findByName(list, 'Track')).toBeUndefined();
  });

  it('are listed A to Z whatever the capitals', () => {
    const sorted = sortGroupPresets([preset('1', 'varsity'), preset('2', 'Baseball'), preset('3', 'Track')]);
    expect(sorted.map(p => p.name)).toEqual(['Baseball', 'Track', 'varsity']);
  });
});

describe('checking groups before they are saved', () => {
  it('needs every group named, with no two the same', () => {
    expect(groupsProblem([])).toBeNull(); // no groups at all is fine for a workout
    expect(groupsProblem([{ id: 'a', name: 'Group A', coachIds: [] }])).toBeNull();
    expect(groupsProblem([{ id: 'a', name: '   ', coachIds: [] }])).toMatch(/name/);
    expect(
      groupsProblem([
        { id: 'a', name: 'Rack', coachIds: [] },
        { id: 'b', name: ' rack ', coachIds: [] },
      ]),
    ).toMatch(/different name/);
  });

  it('counts each coach once, however many groups they look after', () => {
    const groups = [
      { id: 'a', name: 'A', coachIds: [C1, C2] },
      { id: 'b', name: 'B', coachIds: [C2, C3] },
    ];
    expect(countCoaches(groups)).toBe(3);
    expect(describeGroups(groups)).toBe('2 groups · 3 coaches');
    expect(describeGroups([{ id: 'a', name: 'A', coachIds: [C1] }])).toBe('1 group · 1 coach');
  });
});

describe('applying a coach preset to a workout', () => {
  const saved = preset('p', 'Staff', [
    { id: 'old-1', name: 'Group A', coachIds: [C1, C2] },
    { id: 'old-2', name: 'Group B', coachIds: [C3] },
  ]);
  let n = 0;
  const newId = () => `new-${++n}`;

  it('gives the workout fresh copies with new ids, and leaves the preset alone', () => {
    n = 0;
    const r = groupsFromPreset(saved, new Set([C1, C2, C3]), newId);
    expect(r.groups).toEqual([
      { id: 'new-1', name: 'Group A', coachIds: [C1, C2] },
      { id: 'new-2', name: 'Group B', coachIds: [C3] },
    ]);
    expect(r.dropped).toBe(0);
    r.groups[0].coachIds.push('x');
    expect(saved.groups[0].coachIds).toEqual([C1, C2]); // editing the copy never edits the preset
    expect(saved.groups[0].id).toBe('old-1');
  });

  it('leaves out coaches who are no longer active, and says how many', () => {
    n = 0;
    const r = groupsFromPreset(saved, new Set([C1]), newId);
    expect(r.groups.map(g => g.coachIds)).toEqual([[C1], []]);
    expect(r.dropped).toBe(2);
    expect(r.groups.map(g => g.name)).toEqual(['Group A', 'Group B']); // the groups themselves stay
  });
});

describe('what the server accepts', () => {
  const groups = [{ id: 'g', name: 'Group A', coachIds: [C1] }];
  const base = { date: '2026-11-12', startTime: null, team: 'Football', title: 'Lower', notes: '', plan: [{ type: 'block', id: 'b', label: 'Go', kind: 'work', seconds: 30 }] };

  it('lets a workout edit leave the groups out (they are then kept), but a new workout starts with none', () => {
    const edit = sessionUpdateSchema.parse(base);
    expect(edit.groups).toBeUndefined(); // "not sent" is different from "empty": it means keep what is stored
    expect(sessionUpdateSchema.parse({ ...base, groups: [] }).groups).toEqual([]); // empty still clears them
    expect(sessionUpdateSchema.parse({ ...base, groups }).groups).toEqual(groups);
    expect(sessionInputSchema.parse(base).groups).toEqual([]);
  });

  it('still refuses bad groups on an edit', () => {
    expect(sessionUpdateSchema.safeParse({ ...base, groups: [{ id: 'a', name: ' ', coachIds: [] }] }).success).toBe(false);
    expect(sessionUpdateSchema.safeParse({ ...base, extra: 1 }).success).toBe(false);
  });

  it('replaces just the groups, with an empty list meaning "none"', () => {
    expect(groupsUpdateSchema.safeParse({ groups }).success).toBe(true);
    expect(groupsUpdateSchema.safeParse({ groups: [] }).success).toBe(true);
    expect(groupsUpdateSchema.safeParse({ groups, title: 'sneaky' }).success).toBe(false);
    expect(groupsUpdateSchema.safeParse({}).success).toBe(false);
  });

  it('wants a named preset with at least one group, up to 12, with different names', () => {
    expect(groupPresetCreateSchema.safeParse({ name: 'Football staff', groups }).success).toBe(true);
    expect(groupPresetCreateSchema.safeParse({ name: '   ', groups }).success).toBe(false);
    expect(groupPresetCreateSchema.safeParse({ name: 'x'.repeat(61), groups }).success).toBe(false);
    expect(groupPresetCreateSchema.safeParse({ name: 'Empty', groups: [] }).success).toBe(false);
    expect(
      groupPresetCreateSchema.safeParse({
        name: 'Twins',
        groups: [
          { id: 'a', name: 'Same', coachIds: [] },
          { id: 'b', name: 'same', coachIds: [] },
        ],
      }).success,
    ).toBe(false);
    expect(groupPresetCreateSchema.safeParse({ name: 'Many', groups: Array.from({ length: 13 }, (_, i) => ({ id: `g${i}`, name: `G${i}`, coachIds: [] })) }).success).toBe(false);
    expect(groupPresetCreateSchema.safeParse({ name: 'Real people only', groups: [{ id: 'a', name: 'A', coachIds: ['not-a-uuid'] }] }).success).toBe(false);
    expect(groupPresetCreateSchema.safeParse({ name: 'Extra', groups, folder: 'x' }).success).toBe(false);
  });

  it('lets a preset be renamed and/or have its groups replaced, but not an empty change', () => {
    expect(groupPresetUpdateSchema.safeParse({ name: 'New name' }).success).toBe(true);
    expect(groupPresetUpdateSchema.safeParse({ groups }).success).toBe(true);
    expect(groupPresetUpdateSchema.safeParse({}).success).toBe(false);
    expect(groupPresetUpdateSchema.safeParse({ groups: [] }).success).toBe(false);
  });
});
