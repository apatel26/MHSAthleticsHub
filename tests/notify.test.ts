import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addDaysYmd, ymdInTz } from '@/lib/time';
import { defaultPrefs, type ResolvedPrefs } from '@/lib/notify-prefs';
import type { NotifyTarget } from '@/lib/users';
import type { TeamSession } from '@/lib/team-sessions';
import type { Notice } from '@/lib/push-messages';

// next/server's after() only works inside a request, so run the task right away and let the tests wait for it.
const { pending, state } = vi.hoisted(() => ({
  pending: [] as Promise<unknown>[],
  state: { targets: [] as unknown[], mailOk: true, mails: [] as Array<Array<{ to: string; subject: string; html: string; text: string }>> },
}));
vi.mock('next/server', () => ({
  after: (task: () => Promise<unknown>) => {
    pending.push(task());
  },
}));
vi.mock('@/lib/users', () => ({ listNotifyTargets: vi.fn(async () => state.targets) }));
vi.mock('@/lib/email', async importOriginal => {
  const real = await importOriginal<typeof import('@/lib/email')>();
  return {
    ...real,
    sendBatchMail: vi.fn(async (msgs: Array<{ to: string; subject: string; html: string; text: string }>) => {
      state.mails.push(msgs);
      return { ok: state.mailOk };
    }),
  };
});

import {
  combine,
  deliver,
  morningEmails,
  newAssignments,
  notifyAssignments,
  notifyCopiedDay,
  notifyEnabled,
  notifyPassword,
  notifyPeople,
  notifyWorkout,
  pickRecipients,
  planSwitch,
  sendMorningPush,
  sendSwitch,
  sessionsFor,
} from '@/lib/notify';

const APP_ID = '12345678-1234-1234-1234-123456789abc';
const today = ymdInTz();
const tomorrow = addDaysYmd(today, 1);

function person(id: string, change: (p: ResolvedPrefs) => void = () => {}, email = `${id}@example.com`): NotifyTarget {
  const prefs = defaultPrefs();
  change(prefs);
  return { id, name: `Person ${id.toUpperCase()}`, email, prefs };
}

const workoutAdded: Notice = { event: 'workoutAdded', scoped: true, title: 'New workout · Football', body: 'Today: Lower body', path: '/dashboard' };

let fetchMock: ReturnType<typeof vi.fn>;
let errorSpy: ReturnType<typeof vi.spyOn>;
const pushBody = (call: number) => JSON.parse((fetchMock.mock.calls[call][1] as RequestInit).body as string);
const pushedTo = (call: number): string[] => pushBody(call).include_aliases.external_id;

beforeEach(() => {
  pending.length = 0;
  state.targets = [];
  state.mailOk = true;
  state.mails = [];
  process.env.ONESIGNAL_APP_ID = APP_ID;
  process.env.ONESIGNAL_REST_API_KEY = 'not-a-real-key-tests-only';
  process.env.RESEND_API_KEY = 're_not_real_tests_only';
  delete process.env.ONESIGNAL_API_URL;
  delete process.env.VERCEL_ENV;
  fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: 'n-1' }), { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  delete process.env.ONESIGNAL_APP_ID;
  delete process.env.ONESIGNAL_REST_API_KEY;
  delete process.env.RESEND_API_KEY;
  vi.unstubAllGlobals();
  errorSpy.mockRestore();
});

const settle = () => Promise.all(pending);

describe('who gets a notice', () => {
  it('sends by push to everyone who has it on, except the person who made the change', () => {
    const r = pickRecipients([person('a'), person('b'), person('c', p => void (p.events.workoutAdded.push = false))], workoutAdded, { exclude: 'a' });
    expect(r.push).toEqual(['b']);
    expect(r.email).toEqual([]); // email for workout changes is off until someone asks for it
  });

  it('adds email for the people who turned it on, and never to a placeholder address', () => {
    const r = pickRecipients(
      [
        person('a', p => void (p.events.workoutAdded.email = true)),
        person('b', p => void (p.events.workoutAdded.email = true), 'b@athletics.invalid'),
        person('c'),
      ],
      workoutAdded,
    );
    expect(r.email.map(t => t.id)).toEqual(['a']);
    expect(r.push).toEqual(['a', 'b', 'c']);
  });

  it('lets someone have email only, push only, both or neither', () => {
    const t = [
      person('both', p => void (p.events.workoutAdded.email = true)),
      person('emailOnly', p => {
        p.events.workoutAdded.email = true;
        p.events.workoutAdded.push = false;
      }),
      person('pushOnly'),
      person('neither', p => void (p.events.workoutAdded.push = false)),
    ];
    const r = pickRecipients(t, workoutAdded);
    expect(r.push).toEqual(['both', 'pushOnly']);
    expect(r.email.map(x => x.id)).toEqual(['both', 'emailOnly']);
  });

  it('skips people on "only my groups" unless the workout has them in a group', () => {
    const t = [person('mine', p => void (p.scope = 'mine')), person('other', p => void (p.scope = 'mine')), person('all')];
    expect(pickRecipients(t, workoutAdded, { involved: ['mine'] }).push).toEqual(['mine', 'all']);
    expect(pickRecipients(t, workoutAdded, { involved: [] }).push).toEqual(['all']);
  });

  it('does not apply "only my groups" to a message that is already about one person', () => {
    const assigned: Notice = { event: 'groupAssigned', title: 't', body: 'b', path: '/' };
    const t = [person('mine', p => void (p.scope = 'mine'))];
    expect(pickRecipients(t, assigned, { only: ['mine'] }).push).toEqual(['mine']);
  });

  it('can be limited to specific people', () => {
    expect(pickRecipients([person('a'), person('b')], workoutAdded, { only: ['b'] }).push).toEqual(['b']);
  });
});

describe('sending', () => {
  it('sends the push and the email together, with the same words and a line saying how to switch it off', async () => {
    state.targets = [person('a', p => void (p.events.workoutAdded.email = true)), person('b')];
    const result = await deliver(workoutAdded);
    expect(result).toEqual({ push: 'sent', emailed: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(pushedTo(0)).toEqual(['a', 'b']);
    expect(state.mails).toHaveLength(1);
    const [mail] = state.mails[0];
    expect(mail.to).toBe('a@example.com');
    expect(mail.subject).toBe('New workout · Football');
    expect(mail.text).toContain('Today: Lower body');
    expect(mail.text).toContain('A workout is added'); // names the Settings option that controls it
    expect(mail.html).toContain('Hi Person');
  });

  it('works with email only when push is not set up', async () => {
    delete process.env.ONESIGNAL_REST_API_KEY;
    state.targets = [person('a', p => void (p.events.workoutAdded.email = true))];
    expect(await deliver(workoutAdded)).toEqual({ push: 'not_configured', emailed: 1 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('works with push only when email is not set up', async () => {
    delete process.env.RESEND_API_KEY;
    state.targets = [person('a', p => void (p.events.workoutAdded.email = true))];
    expect(await deliver(workoutAdded)).toEqual({ push: 'sent', emailed: 0 });
    expect(state.mails).toHaveLength(0);
  });

  it('does nothing at all, and touches nothing, when neither is set up', async () => {
    delete process.env.ONESIGNAL_REST_API_KEY;
    delete process.env.RESEND_API_KEY;
    expect(notifyEnabled()).toBe(false);
    expect(await deliver(workoutAdded)).toEqual({ push: 'not_configured', emailed: 0 });
    notifyWorkout('added', { id: 'w', date: today, startTime: null, team: 'Football', title: 'T', notes: '', plan: [] }, 'x');
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(state.mails).toHaveLength(0);
  });

  it('never throws when email or push fails', async () => {
    state.targets = [person('a', p => void (p.events.workoutAdded.email = true))];
    state.mailOk = false;
    fetchMock.mockRejectedValueOnce(new Error('network down'));
    expect(await deliver(workoutAdded)).toEqual({ push: 'failed', emailed: 0 });
  });
});

describe('workout notices', () => {
  const w = { id: 'w1', date: today, startTime: '15:30', team: 'Football', title: 'Lower body', notes: '', plan: [] };

  it("goes to everyone except the person who made the change, honouring each person's choices", async () => {
    state.targets = [person('u1'), person('u2'), person('u3', p => void (p.events.workoutAdded.push = false))];
    notifyWorkout('added', w, 'u2');
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(pushedTo(0)).toEqual(['u1']);
  });

  it('stays quiet for workouts that are not for today or tomorrow', async () => {
    state.targets = [person('u1')];
    notifyWorkout('added', { ...w, date: addDaysYmd(today, 4) }, 'x');
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("tells the coaches of the workout's groups, and the people who see everything, but not other \"only my groups\" people", async () => {
    state.targets = [person('coach', p => void (p.scope = 'mine')), person('away', p => void (p.scope = 'mine')), person('boss')];
    notifyWorkout('updated', { ...w, groups: [{ id: 'g', name: 'Group A', coachIds: ['coach'] }] }, 'x');
    await settle();
    expect(pushedTo(0)).toEqual(['coach', 'boss']);
  });

  it('sends one notice for a whole copied day', async () => {
    state.targets = [person('u1')];
    notifyCopiedDay(tomorrow, [{ team: 'Football' }, { team: 'Volleyball' }, { team: 'Track' }], 'x');
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(pushBody(0).headings.en).toBe('3 workouts added · Tomorrow');
  });
});

describe('other notices', () => {
  it('tells the person whose password changed, and only them', async () => {
    state.targets = [person('me'), person('other')];
    notifyPassword('changed', 'me');
    await settle();
    expect(pushedTo(0)).toEqual(['me']);
    expect(state.mails[0].map(m => m.to)).toEqual(['me@example.com']); // security notice: email is on by default
  });

  it('tells the people who asked to hear about changes to people, but not the person who made them', async () => {
    state.targets = [
      person('admin1', p => void (p.events.peopleChanged.push = true)),
      person('admin2', p => void (p.events.peopleChanged.push = true)),
      person('quiet'),
    ];
    notifyPeople('added', 'Alex Kim', { id: 'admin1', fullName: 'Sam Lee' });
    await settle();
    expect(pushedTo(0)).toEqual(['admin2']);
    expect(pushBody(0).contents.en).toBe('Alex Kim was added by Sam Lee.');
  });
});

describe('putting coaches in charge of groups', () => {
  const g = (id: string, name: string, ...coachIds: string[]) => ({ id, name, coachIds });
  const base = { date: today, team: 'Football', startTime: '15:30' };

  it('finds who is new: a new workout means everyone, an edit means only the additions', () => {
    const groups = [g('g1', 'Group A', 'c1', 'c2'), g('g2', 'Group B', 'c3')];
    expect([...newAssignments(null, { ...base, groups })].map(([c, n]) => `${c}:${n.join('+')}`).sort()).toEqual(['c1:Group A', 'c2:Group A', 'c3:Group B']);
    const before = { ...base, groups: [g('g1', 'Group A', 'c1')] };
    expect([...newAssignments(before, { ...base, groups })].map(([c]) => c).sort()).toEqual(['c2', 'c3']);
  });

  it('does not count renaming a group, or saving again, as a new assignment', () => {
    const before = { ...base, groups: [g('g1', 'Group A', 'c1')] };
    expect(newAssignments(before, { ...base, groups: [g('g1', 'Squat rack', 'c1')] }).size).toBe(0);
    expect(newAssignments(before, before).size).toBe(0);
  });

  it('counts moving a coach to a different group as a new assignment', () => {
    const before = { ...base, groups: [g('g1', 'Group A', 'c1'), g('g2', 'Group B')] };
    const after = { ...base, groups: [g('g1', 'Group A'), g('g2', 'Group B', 'c1')] };
    expect([...newAssignments(before, after)]).toEqual([['c1', ['Group B']]]);
  });

  it('sends each new coach one message naming their groups, and not the person who assigned them', async () => {
    state.targets = [person('c1'), person('c2'), person('boss')];
    notifyAssignments([{ before: null, after: { ...base, groups: [g('g1', 'Group A', 'c1', 'boss'), g('g2', 'Group B', 'c1', 'c2')] } }], 'boss');
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const byRecipient = Object.fromEntries([0, 1].map(i => [pushedTo(i)[0], pushBody(i).contents.en]));
    expect(byRecipient.c1).toContain('Group A, Group B');
    expect(byRecipient.c2).toContain('Group B');
    expect(byRecipient.c2).not.toContain('Group A');
    expect(byRecipient.boss).toBeUndefined();
  });

  it('puts several workouts in one message for the same coach', async () => {
    state.targets = [person('c1')];
    notifyAssignments(
      [
        { before: null, after: { ...base, team: 'Football', groups: [g('g1', 'Group A', 'c1')] } },
        { before: null, after: { ...base, team: 'Track', date: tomorrow, groups: [g('g2', 'Sprinters', 'c1')] } },
      ],
      null,
    );
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(pushBody(0).headings.en).toBe("You're assigned to 2 workouts");
  });

  it('ignores workouts in the past or far in the future, and respects a coach who turned the message off', async () => {
    state.targets = [person('c1'), person('c2', p => void (p.events.groupAssigned.push = false))];
    notifyAssignments(
      [
        { before: null, after: { ...base, date: addDaysYmd(today, -1), groups: [g('g1', 'A', 'c1')] } },
        { before: null, after: { ...base, date: addDaysYmd(today, 40), groups: [g('g2', 'B', 'c1')] } },
        { before: null, after: { ...base, groups: [g('g3', 'C', 'c2')] } },
      ],
      null,
    );
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('Switch groups', () => {
  const groups = [
    { id: 'g1', name: 'Group A', coachIds: ['c1', 'c2'] },
    { id: 'g2', name: 'Group B', coachIds: ['c2', 'c3'] },
  ];
  const session = { team: 'Football', groups };

  it("alerts only the coaches of this workout's groups, never anyone else", () => {
    const plan = planSwitch(session, [person('c1'), person('c2'), person('c3'), person('bystander')]);
    expect(plan.assigned).toBe(3);
    expect(plan.recipients).toBe(3);
    expect(plan.batches.flatMap(b => b.ids).sort()).toEqual(['c1', 'c2', 'c3']);
  });

  it('tells each coach about their own group(s) in one message per distinct set', () => {
    const plan = planSwitch(session, [person('c1'), person('c2'), person('c3')]);
    expect(plan.batches).toHaveLength(3); // A, A+B, B
    const bodyFor = (id: string) => plan.batches.find(b => b.ids.includes(id))!.notice.body;
    expect(bodyFor('c1')).toBe('Your group (Group A): move to your next station now.');
    expect(bodyFor('c2')).toBe('Your groups (Group A, Group B): move to your next station now.');
    expect(plan.batches.every(b => b.notice.urgent === true && b.notice.event === 'switchGroups')).toBe(true);
    // two coaches with identical groups share a single message
    const shared = planSwitch({ team: 'T', groups: [{ id: 'x', name: 'Only', coachIds: ['c1', 'c2'] }] }, [person('c1'), person('c2')]);
    expect(shared.batches).toHaveLength(1);
    expect(shared.batches[0].ids).toEqual(['c1', 'c2']);
  });

  it('skips a coach who turned the alert off, but still counts them as assigned', () => {
    const plan = planSwitch(session, [person('c1', p => void (p.events.switchGroups.push = false)), person('c2'), person('c3')]);
    expect(plan.assigned).toBe(3);
    expect(plan.recipients).toBe(2);
    expect(plan.batches.flatMap(b => b.ids)).not.toContain('c1');
  });

  it('has nobody to alert when the workout has no groups or coaches', () => {
    const plan = planSwitch({ team: 'Football', groups: [] }, [person('c1')]);
    expect(plan).toMatchObject({ assigned: 0, recipients: 0, batches: [] });
    expect(planSwitch({ team: 'Football', groups: [{ id: 'g', name: 'Empty', coachIds: [] }] }, [person('c1')]).recipients).toBe(0);
  });

  it('sends urgent, top-priority, short-lived requests', async () => {
    const plan = planSwitch(session, [person('c1'), person('c2'), person('c3')]);
    expect(await sendSwitch(plan)).toBe('sent');
    expect(fetchMock).toHaveBeenCalledTimes(3);
    for (let i = 0; i < 3; i++) {
      const body = pushBody(i);
      expect(body).toMatchObject({ priority: 10, ttl: 120, data: { kind: 'switch-groups' } });
      expect(body.headings.en).toBe('SWITCH GROUPS NOW · Football');
      expect(body.web_push_topic).toBeUndefined();
    }
  });
});

describe('1 minute warning', () => {
  const groups = [
    { id: 'g1', name: 'Group A', coachIds: ['c1', 'c2'] },
    { id: 'g2', name: 'Group B', coachIds: ['c2', 'c3'] },
  ];
  const session = { team: 'Football', groups };

  it('goes to the same people as Switch groups: the coaches of this workout, nobody else', () => {
    const targets = [person('c1'), person('c2'), person('c3'), person('bystander')];
    const warning = planSwitch(session, targets, 'warning');
    const now = planSwitch(session, targets, 'now');
    expect(warning.assigned).toBe(3);
    expect(warning.recipients).toBe(3);
    expect(warning.batches.flatMap(b => b.ids).sort()).toEqual(['c1', 'c2', 'c3']);
    expect(warning.batches.flatMap(b => b.ids).sort()).toEqual(now.batches.flatMap(b => b.ids).sort());
  });

  it('tells each coach about their own group(s), in the warning wording', () => {
    const plan = planSwitch(session, [person('c1'), person('c2'), person('c3')], 'warning');
    expect(plan.batches).toHaveLength(3); // A, A+B, B
    const bodyFor = (id: string) => plan.batches.find(b => b.ids.includes(id))!.notice.body;
    expect(bodyFor('c1')).toBe('Your group (Group A): get ready to switch stations in 1 minute.');
    expect(bodyFor('c2')).toBe('Your groups (Group A, Group B): get ready to switch stations in 1 minute.');
    expect(plan.batches.every(b => b.notice.urgent === true && b.notice.event === 'switchWarning')).toBe(true);
  });

  it('follows its own switch: a coach can keep one alert and turn the other off', () => {
    const noWarning = (p: ResolvedPrefs) => void (p.events.switchWarning.push = false);
    const noNow = (p: ResolvedPrefs) => void (p.events.switchGroups.push = false);
    const targets = [person('c1', noWarning), person('c2', noNow), person('c3')];
    const warning = planSwitch(session, targets, 'warning');
    expect(warning.assigned).toBe(3);
    expect(warning.recipients).toBe(2);
    expect(warning.batches.flatMap(b => b.ids)).not.toContain('c1');
    expect(warning.batches.flatMap(b => b.ids)).toContain('c2');
    const now = planSwitch(session, targets, 'now');
    expect(now.batches.flatMap(b => b.ids)).toContain('c1');
    expect(now.batches.flatMap(b => b.ids)).not.toContain('c2');
  });

  it('leaves Switch groups alone: no argument still means "switch now"', () => {
    const plan = planSwitch(session, [person('c1')]);
    expect(plan.batches[0].notice).toMatchObject({ event: 'switchGroups', kind: 'switch-groups' });
  });

  it('has nobody to warn when the workout has no groups or coaches', () => {
    expect(planSwitch({ team: 'Football', groups: [] }, [person('c1')], 'warning')).toMatchObject({ assigned: 0, recipients: 0, batches: [] });
  });

  it('sends urgent, top-priority, short-lived requests that the open page can tell apart from the switch alarm', async () => {
    const plan = planSwitch(session, [person('c1'), person('c2'), person('c3')], 'warning');
    expect(await sendSwitch(plan)).toBe('sent');
    expect(fetchMock).toHaveBeenCalledTimes(3);
    for (let i = 0; i < 3; i++) {
      const body = pushBody(i);
      expect(body).toMatchObject({ priority: 10, ttl: 120, data: { kind: 'switch-warning' } });
      expect(body.headings.en).toBe('1 MINUTE TO SWITCH · Football');
      expect(body.web_push_topic).toBeUndefined();
    }
  });
});

describe('the morning schedule', () => {
  const session = (id: string, team: string, coachIds: string[] = []): TeamSession => ({
    id,
    date: today,
    startTime: '15:30',
    team,
    title: 'Lower body',
    notes: '',
    plan: [{ type: 'block', id: 'b', label: 'Work', kind: 'work', seconds: 30, exercises: [{ name: 'Squat', reps: '5x5', side: 'both' }] }],
    groups: coachIds.length ? [{ id: `g-${id}`, name: 'Group A', coachIds }] : [],
    createdAt: '',
    updatedAt: '',
  });
  const sessions = [session('s1', 'Football', ['coach']), session('s2', 'Volleyball')];

  it('shows everyone everything, and "only my groups" people only their own workouts', () => {
    const mine = person('coach', p => void (p.scope = 'mine'));
    const away = person('away', p => void (p.scope = 'mine'));
    const boss = person('boss');
    expect(sessionsFor(mine, sessions).map(s => s.team)).toEqual(['Football']);
    expect(sessionsFor(away, sessions)).toEqual([]);
    expect(sessionsFor(boss, sessions).map(s => s.team)).toEqual(['Football', 'Volleyball']);
  });

  it('emails each person only their own workouts, only if they want it, and nothing if they have none', () => {
    const emails = morningEmails(today, sessions, [
      person('boss'),
      person('coach', p => void (p.scope = 'mine')),
      person('away', p => void (p.scope = 'mine')),
      person('off', p => void (p.events.morning.email = false)),
      person('placeholder', () => {}, 'x@athletics.invalid'),
    ]);
    expect(emails.map(e => e.to).sort()).toEqual(['boss@example.com', 'coach@example.com']);
    const bossText = emails.find(e => e.to === 'boss@example.com')!.text;
    const coachText = emails.find(e => e.to === 'coach@example.com')!.text;
    expect(bossText).toContain('Volleyball');
    expect(coachText).toContain('Football');
    expect(coachText).not.toContain('Volleyball');
  });

  it('pushes one shared message to people who see everything and a personal one to "only my groups" people', async () => {
    const targets = [person('boss'), person('boss2'), person('coach', p => void (p.scope = 'mine')), person('away', p => void (p.scope = 'mine')), person('off', p => void (p.events.morning.push = false))];
    expect(await sendMorningPush(today, sessions, targets)).toBe('sent');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(pushedTo(0)).toEqual(['boss', 'boss2']);
    expect(pushBody(0).contents.en).toBe('2 sessions: Football, Volleyball');
    expect(pushedTo(1)).toEqual(['coach']);
    expect(pushBody(1).contents.en).toBe('1 session: Football');
  });

  it('does nothing when push is not set up', async () => {
    delete process.env.ONESIGNAL_REST_API_KEY;
    expect(await sendMorningPush(today, sessions, [person('boss')])).toBe('not_configured');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('combines several results into one honest answer', () => {
    expect(combine([])).toBe('no_recipients');
    expect(combine(['no_device', 'sent'])).toBe('sent');
    expect(combine(['no_device', 'failed'])).toBe('failed');
    expect(combine(['no_device'])).toBe('no_device');
  });
});
