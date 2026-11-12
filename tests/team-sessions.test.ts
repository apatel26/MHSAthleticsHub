import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A fake database that can behave like one that has not been given the groups column yet.
const { state } = vi.hoisted(() => ({
  state: { hasGroupsColumn: true, failWith: null as { code: string; message: string } | null, writes: [] as Array<Record<string, unknown>> },
}));

vi.mock('@/lib/db', async () => {
  // A real database answers with the whole saved row, not just the columns that were written.
  const { encrypt, encryptJson } = await import('@/lib/crypto');
  const stored = {
    team_enc: encrypt('Football', 'ath_team_sessions.team'),
    title_enc: encrypt('Lower body', 'ath_team_sessions.title'),
    plan_enc: encryptJson([], 'ath_team_sessions.plan'),
  };
  const write = (cols: Record<string, unknown>) => {
    state.writes.push(cols);
    let result: { data: unknown; error: { code: string; message: string } | null };
    if (state.failWith) result = { data: null, error: state.failWith };
    else if (!state.hasGroupsColumn && 'groups_enc' in cols) {
      result = { data: null, error: { code: 'PGRST204', message: "Could not find the 'groups_enc' column of 'ath_team_sessions' in the schema cache" } };
    } else {
      result = {
        data: { id: 's1', entry_date: '2026-11-10', start_time: '15:30:00', notes_enc: null, created_at: '', updated_at: '', ...stored, ...cols },
        error: null,
      };
    }
    const done = () => Promise.resolve(result);
    return { select: () => ({ single: done, maybeSingle: done }) };
  };
  return {
    must: <T>(res: { data: T | null; error: { message: string } | null }, what: string): T => {
      if (res.error) throw new Error(`Database error: ${what}`);
      return res.data as T;
    },
    db: () => ({ from: () => ({ insert: (cols: Record<string, unknown>) => write(cols), update: (cols: Record<string, unknown>) => ({ eq: () => write(cols) }) }) }),
  };
});

import { createSession, setSessionGroups, updateSession, type SessionInput } from '@/lib/team-sessions';

const input: SessionInput = {
  date: '2026-11-10',
  startTime: '15:30',
  team: 'Football',
  title: 'Lower body',
  notes: '',
  plan: [{ type: 'block', id: 'b', label: 'Go', kind: 'work', seconds: 30 }],
  groups: [{ id: 'g1', name: 'Group A', coachIds: ['c1', 'c2'] }],
};

let errorSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  state.hasGroupsColumn = true;
  state.failWith = null;
  state.writes = [];
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => errorSpy.mockRestore());

describe('saving a workout with groups', () => {
  it('stores the groups encrypted and reads them back', async () => {
    const s = await createSession(input, 'u1');
    expect(state.writes).toHaveLength(1);
    expect(String(state.writes[0].groups_enc)).toMatch(/^v1\./);
    expect(JSON.stringify(state.writes[0])).not.toContain('Group A');
    expect(s.groups).toEqual(input.groups);
  });

  it('stores nothing for a workout with no groups', async () => {
    const s = await createSession({ ...input, groups: [] }, 'u1');
    expect(state.writes[0].groups_enc).toBeNull();
    expect(s.groups).toEqual([]);
  });

  it('keeps saving a new workout if the database has not been given the groups column yet (a missed upgrade step)', async () => {
    state.hasGroupsColumn = false;
    const s = await createSession(input, 'u1');
    expect(state.writes).toHaveLength(2); // the first try was refused, the second went through without groups
    expect('groups_enc' in state.writes[1]).toBe(false);
    expect(s.team).toBe('Football');
    expect(s.groups).toEqual([]);
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('groups_enc'));
  });

  it('keeps saving an edited workout in the same situation', async () => {
    state.hasGroupsColumn = false;
    const s = await updateSession('s1', input);
    expect(state.writes).toHaveLength(2);
    expect('groups_enc' in state.writes[1]).toBe(false);
    expect(s.title).toBe('Lower body');
  });

  it('does not hide any other database error', async () => {
    state.failWith = { code: '23505', message: 'duplicate key value' };
    await expect(createSession(input, 'u1')).rejects.toThrow(/Database error/);
    expect(state.writes).toHaveLength(1); // no pointless second try
  });
});

describe('editing a workout never changes who is in charge unless it says so', () => {
  const { groups, ...withoutGroupsField } = input;
  void groups;

  it('leaves the stored groups alone when the edit does not mention groups', async () => {
    await updateSession('s1', withoutGroupsField);
    expect(state.writes).toHaveLength(1);
    expect('groups_enc' in state.writes[0]).toBe(false); // not written at all, so what is stored stays
    expect(state.writes[0].title_enc).toBeTruthy(); // the rest of the workout is still saved
  });

  it('still clears the groups when the edit says there are none', async () => {
    await updateSession('s1', { ...withoutGroupsField, groups: [] });
    expect(state.writes[0].groups_enc).toBeNull();
  });

  it('still replaces the groups when the edit sends some', async () => {
    const s = await updateSession('s1', { ...withoutGroupsField, groups: input.groups });
    expect(String(state.writes[0].groups_enc)).toMatch(/^v1\./);
    expect(s.groups).toEqual(input.groups);
  });

  it('does not touch the groups of an edited workout on a database without the column, and does not log a false alarm', async () => {
    state.hasGroupsColumn = false;
    await updateSession('s1', withoutGroupsField);
    expect(state.writes).toHaveLength(1); // nothing was refused, so there is no second try
    expect(errorSpy).not.toHaveBeenCalled();
  });
});

describe('Coaches on Site saves only the groups', () => {
  it('writes the groups encrypted and nothing else', async () => {
    const s = await setSessionGroups('s1', input.groups);
    expect(Object.keys(state.writes[0])).toEqual(['groups_enc']);
    expect(String(state.writes[0].groups_enc)).toMatch(/^v1\./);
    expect(JSON.stringify(state.writes[0])).not.toContain('Group A');
    expect(s.groups).toEqual(input.groups);
  });

  it('takes the groups off with an empty list', async () => {
    await setSessionGroups('s1', []);
    expect(state.writes[0]).toEqual({ groups_enc: null });
  });

  it('says so clearly on a database without the groups column, instead of quietly saving nothing', async () => {
    state.hasGroupsColumn = false;
    await expect(setSessionGroups('s1', input.groups)).rejects.toMatchObject({ status: 503, code: 'GROUPS_NOT_READY' });
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('groups_enc'));
  });

  it('does not hide any other database error', async () => {
    state.failWith = { code: '57014', message: 'statement timeout' };
    await expect(setSessionGroups('s1', input.groups)).rejects.toThrow(/Database error/);
  });
});
