import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// An in-memory stand-in for the database table, which can also act like a database that was never given the table.
const { store } = vi.hoisted(() => ({
  store: {
    rows: [] as Array<Record<string, unknown>>,
    failWith: null as { code?: string; message: string } | null,
    writes: [] as Array<Record<string, unknown>>,
    seq: 0,
  },
}));

vi.mock('@/lib/db', () => {
  const answer = (data: unknown) => Promise.resolve(store.failWith ? { data: null, error: store.failWith } : { data, error: null });
  const stamp = () => ({ created_at: `2026-11-12T10:00:${String(store.seq).padStart(2, '0')}Z`, updated_at: '2026-11-12T10:00:00Z' });
  return {
    must: <T>(res: { data: T | null; error: { message: string } | null }, what: string): T => {
      if (res.error) throw new Error(`Database error: ${what}`);
      return res.data as T;
    },
    db: () => ({
      from: () => ({
        select: () => ({ order: () => answer([...store.rows]) }),
        insert: (cols: Record<string, unknown>) => ({
          select: () => ({
            single: () => {
              store.writes.push(cols);
              if (store.failWith) return answer(null);
              store.seq += 1;
              const row = { id: `p${store.seq}`, ...stamp(), ...cols };
              store.rows.push(row);
              return answer(row);
            },
          }),
        }),
        update: (cols: Record<string, unknown>) => ({
          eq: (_column: string, id: string) => ({
            select: () => ({
              maybeSingle: () => {
                store.writes.push(cols);
                const row = store.rows.find(r => r.id === id);
                if (!store.failWith && row) Object.assign(row, cols);
                return answer(store.failWith ? null : (row ?? null));
              },
            }),
          }),
        }),
        delete: () => ({
          eq: (_column: string, id: string) => ({
            select: () => {
              const gone = store.failWith ? [] : store.rows.filter(r => r.id === id);
              if (!store.failWith) store.rows = store.rows.filter(r => r.id !== id);
              return answer(gone.map(r => ({ id: r.id })));
            },
          }),
        }),
      }),
    }),
  };
});

import { createGroupPreset, deleteGroupPreset, groupPresetTableMissing, listGroupPresets, updateGroupPreset } from '@/lib/group-presets';
import { MAX_GROUP_PRESETS } from '@/lib/group-preset-model';

const C1 = '11111111-1111-4111-8111-111111111111';
const C2 = '22222222-2222-4222-8222-222222222222';
const groups = [
  { id: 'g1', name: 'Group A', coachIds: [C1] },
  { id: 'g2', name: 'Group B', coachIds: [C1, C2] },
];

let errorSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  store.rows = [];
  store.failWith = null;
  store.writes = [];
  store.seq = 0;
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => errorSpy.mockRestore());

describe('saving a coach preset', () => {
  it('stores the name and the groups encrypted, and reads them back', async () => {
    const p = await createGroupPreset({ name: '  Football   staff ', groups }, 'u1');
    expect(p.name).toBe('Football staff');
    expect(p.groups).toEqual(groups);
    const written = JSON.stringify(store.writes[0]);
    expect(String(store.writes[0].name_enc)).toMatch(/^v1\./);
    expect(String(store.writes[0].groups_enc)).toMatch(/^v1\./);
    for (const secret of ['Football', 'Group A', C1, C2]) expect(written).not.toContain(secret);
    expect((await listGroupPresets())[0]).toMatchObject({ name: 'Football staff', groups });
  });

  it('lists the presets A to Z', async () => {
    for (const name of ['varsity', 'Baseball', 'Track']) await createGroupPreset({ name, groups }, 'u1');
    expect((await listGroupPresets()).map(p => p.name)).toEqual(['Baseball', 'Track', 'varsity']);
  });

  it('refuses a second preset with the same name, ignoring capitals and extra spaces', async () => {
    await createGroupPreset({ name: 'Football staff', groups }, 'u1');
    await expect(createGroupPreset({ name: 'football   STAFF', groups }, 'u1')).rejects.toMatchObject({ status: 409, code: 'GROUP_PRESET_EXISTS' });
    expect(store.rows).toHaveLength(1);
  });

  it(`stops at ${MAX_GROUP_PRESETS} presets`, async () => {
    for (let i = 0; i < MAX_GROUP_PRESETS; i++) await createGroupPreset({ name: `Preset ${i}`, groups }, 'u1');
    await expect(createGroupPreset({ name: 'One too many', groups }, 'u1')).rejects.toMatchObject({ status: 400, code: 'TOO_MANY_GROUP_PRESETS' });
  });

  it('keeps what a preset holds secret even if two columns were swapped (each has its own key)', async () => {
    await createGroupPreset({ name: 'Football staff', groups }, 'u1');
    const row = store.rows[0];
    [row.name_enc, row.groups_enc] = [row.groups_enc, row.name_enc];
    await expect(listGroupPresets()).rejects.toThrow();
  });
});

describe('changing a coach preset', () => {
  it('replaces its groups and keeps its name', async () => {
    const p = await createGroupPreset({ name: 'Football staff', groups }, 'u1');
    const next = [{ id: 'z', name: 'Only group', coachIds: [C2] }];
    const r = await updateGroupPreset(p.id, { groups: next });
    expect(r).toMatchObject({ id: p.id, name: 'Football staff', groups: next });
    expect(store.writes[1]).not.toHaveProperty('name_enc'); // the name was not rewritten
  });

  it('renames it, but not to a name another preset already has', async () => {
    const a = await createGroupPreset({ name: 'Football staff', groups }, 'u1');
    await createGroupPreset({ name: 'Volleyball', groups }, 'u1');
    await expect(updateGroupPreset(a.id, { name: 'volleyball' })).rejects.toMatchObject({ status: 409, code: 'GROUP_PRESET_EXISTS' });
    expect((await updateGroupPreset(a.id, { name: 'football STAFF' })).name).toBe('football STAFF'); // its own name is not "taken"
  });

  it('says so when the preset was deleted a moment ago', async () => {
    await expect(updateGroupPreset('gone', { groups })).rejects.toMatchObject({ status: 404, code: 'GROUP_PRESET_NOT_FOUND' });
    await expect(deleteGroupPreset('gone')).rejects.toMatchObject({ status: 404, code: 'GROUP_PRESET_NOT_FOUND' });
  });

  it('deletes it', async () => {
    const p = await createGroupPreset({ name: 'Football staff', groups }, 'u1');
    await deleteGroupPreset(p.id);
    expect(await listGroupPresets()).toEqual([]);
  });
});

describe('a database that was never given the coach preset table', () => {
  const missing = [
    { code: '42P01', message: 'relation "public.ath_group_presets" does not exist' },
    { code: 'PGRST205', message: "Could not find the table 'public.ath_group_presets' in the schema cache" },
  ];

  it('recognises both ways the database says so, and nothing else', () => {
    for (const e of missing) expect(groupPresetTableMissing(e)).toBe(true);
    expect(groupPresetTableMissing(null)).toBe(false);
    expect(groupPresetTableMissing({ code: '23505', message: 'duplicate key value' })).toBe(false);
    expect(groupPresetTableMissing({ code: '42P01', message: 'x' })).toBe(true); // 42P01 is "table does not exist" whatever the text
  });

  it.each(missing)('turns it into one readable "not ready" answer for every action ($code)', async error => {
    store.failWith = error;
    const notReady = { status: 503, code: 'GROUP_PRESETS_NOT_READY' };
    await expect(listGroupPresets()).rejects.toMatchObject(notReady);
    await expect(createGroupPreset({ name: 'x', groups }, 'u1')).rejects.toMatchObject(notReady);
    await expect(updateGroupPreset('p1', { groups })).rejects.toMatchObject(notReady);
    await expect(deleteGroupPreset('p1')).rejects.toMatchObject(notReady);
  });

  it('does not hide other database trouble behind that message', async () => {
    store.failWith = { code: '57014', message: 'canceling statement due to statement timeout' };
    const error = await listGroupPresets().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as { code?: string }).code).toBeUndefined();
  });
});
