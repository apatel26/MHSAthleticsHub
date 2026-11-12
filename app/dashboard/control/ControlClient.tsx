'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { ArrowLeftRight, BellRing, Pause, Play, Plus, Minus, RotateCcw, SkipBack, SkipForward, Square, Volume2, VolumeX, WifiOff } from 'lucide-react';
import { apiFetch, errorMessage } from '@/components/api';
import { EmptyState, PageHeader, Spinner } from '@/components/ui';
import type { TvOption } from '@/components/StartOnTv';
import { TimerView } from '@/components/tv/TimerView';
import { useTick, useTvFeed } from '@/components/useTvFeed';
import { formatTime } from '@/lib/time';
import { formatTotal, resolve } from '@/lib/timer/engine';
import type { SessionSummary } from '@/lib/session-summary';
import type { ClientCommand } from '@/lib/timer/schema';

export function ControlClient({ tvs, initialTvId, sessions }: { tvs: TvOption[]; initialTvId: string | null; sessions: SessionSummary[] }) {
  const [tvId, setTvId] = useState(initialTvId);
  const selected = tvs.find(t => t.id === tvId);

  return (
    <>
      <PageHeader title="Remote" subtitle="Run the timer on a TV from your phone. The TV and every phone stay in sync." />

      {tvs.length === 0 ? (
        <EmptyState
          title="No TV connected yet"
          body="Add the weight room TV first, then come back here to control it."
          action={
            <Link href="/dashboard/tvs" className="btn btn-primary">
              Add a TV
            </Link>
          }
        />
      ) : (
        <>
          {tvs.length > 1 ? (
            <div className="mb-5 flex flex-wrap gap-2" role="tablist" aria-label="Choose a TV">
              {tvs.map(t => (
                <button
                  key={t.id}
                  role="tab"
                  aria-selected={t.id === tvId}
                  onClick={() => setTvId(t.id)}
                  className={`btn btn-sm ${t.id === tvId ? 'btn-primary' : 'btn-ghost'}`}
                >
                  {t.name}
                </button>
              ))}
            </div>
          ) : null}

          {selected && selected.paired ? (
            <RemotePanel key={selected.id} tv={selected} sessions={sessions} />
          ) : selected ? (
            <EmptyState
              title={`${selected.name} is not connected`}
              body="Open the TV page on the screen and type its pairing PIN. You can create a new PIN on the TVs page."
              action={
                <Link href="/dashboard/tvs" className="btn btn-primary">
                  Go to TVs
                </Link>
              }
            />
          ) : null}
        </>
      )}
    </>
  );
}

/** Volume slider for the TV's beeps. Saves a moment after you stop dragging; the TV beeps once at the new level. */
function VolumeControl({ tvId, current, soundOn }: { tvId: string; current: number; soundOn: boolean }) {
  const [pending, setPending] = useState<number | null>(null); // what the slider shows while a change is on its way
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const releaseTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const shown = pending ?? current;

  useEffect(
    () => () => {
      clearTimeout(saveTimer.current);
      clearTimeout(releaseTimer.current);
    },
    [],
  );

  function change(v: number) {
    setPending(v);
    clearTimeout(saveTimer.current);
    clearTimeout(releaseTimer.current);
    saveTimer.current = setTimeout(async () => {
      try {
        await apiFetch(`/api/tvs/${tvId}/settings`, { method: 'PATCH', body: { volume: v } });
        // Keep showing what you set until the next refresh from the server has caught up, so the slider never jumps back.
        releaseTimer.current = setTimeout(() => setPending(p => (p === v ? null : p)), 2500);
      } catch (e) {
        toast.error(errorMessage(e));
        setPending(null);
      }
    }, 400);
  }

  return (
    <section className="card p-4">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-sm font-bold uppercase tracking-widest text-ink-3">
          {shown === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />} TV volume
        </h2>
        <span className="text-sm font-extrabold tabular-nums">{shown}%</span>
      </div>
      <input type="range" className="w-full" min={0} max={100} step={5} value={shown} aria-label="TV volume" onChange={e => change(Number(e.target.value))} />
      <p className="mt-2 text-xs text-ink-3">
        {soundOn
          ? "The TV beeps once when you change it. 100% is the loudest the TV can go, so also check the TV's own volume."
          : 'Sound is turned off for this TV. Turn it on with Customize on the TVs page.'}
      </p>
    </section>
  );
}

function RemotePanel({ tv, sessions }: { tv: TvOption; sessions: SessionSummary[] }) {
  const { feed, serverNow, send } = useTvFeed({ kind: 'user', tvId: tv.id });
  useTick(250);
  const [busy, setBusy] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [warning, setWarning] = useState(false);

  const state = feed.state;
  const idle = state.status === 'idle';
  const running = state.status === 'running';
  const now = serverNow();
  const done = resolve(state, now)?.done ?? false;

  async function act(cmd: ClientCommand) {
    if (busy) return;
    setBusy(true);
    try {
      await send(cmd);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  // The workout that is running, if it is one of today's: its groups say how many coaches the alert will reach.
  const runningSession = sessions.find(s => s.id === state.sessionId);
  const coachCount = new Set((runningSession?.groups ?? []).flatMap(g => g.coachIds)).size;

  /** Flashes SWITCH GROUPS on the TV and sends an urgent alert to the coaches of this workout's groups. */
  async function switchGroups() {
    if (switching) return;
    setSwitching(true);
    try {
      const r = await apiFetch<{ assigned: number; notified: number; push: boolean }>(`/api/tvs/${tv.id}/switch-groups`, { method: 'POST' });
      if (r.assigned === 0) toast("The TV is flashing. No coaches are assigned to this workout's groups yet, so nobody else was alerted.");
      else if (!r.push) toast('The TV is flashing. Push notifications are not set up on this site, so no phones were alerted.');
      else if (r.notified === 0) toast('The TV is flashing. The coaches in charge have this alert turned off.');
      else toast.success(`Alerted ${r.notified} coach${r.notified === 1 ? '' : 'es'} and flashed the TV.`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setTimeout(() => setSwitching(false), 3000); // a short pause, so a double tap cannot alert everyone twice
    }
  }

  /** Sends the "1 minute until you switch" heads-up to the coaches of this workout's groups. The TV is left alone. */
  async function switchWarning() {
    if (warning) return;
    setWarning(true);
    try {
      const r = await apiFetch<{ assigned: number; notified: number; push: boolean }>(`/api/tvs/${tv.id}/switch-warning`, { method: 'POST' });
      if (r.assigned === 0) toast("No coaches are assigned to this workout's groups yet, so nobody was warned.");
      else if (!r.push) toast('Push notifications are not set up on this site, so no phones were warned.');
      else if (r.notified === 0) toast('The coaches in charge have this warning turned off.');
      else toast.success(`Warned ${r.notified} coach${r.notified === 1 ? '' : 'es'}: 1 minute until the switch.`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setTimeout(() => setWarning(false), 3000); // a short pause, so a double tap cannot warn everyone twice
    }
  }

  async function startSession(id: string) {
    if (!idle && !done && !window.confirm('Replace the workout that is running?')) return;
    await act({ type: 'start', sessionId: id });
  }

  if (feed.status === 'loading') {
    return (
      <div className="card flex items-center justify-center gap-3 p-10 text-ink-2">
        <Spinner /> Connecting to {tv.name}…
      </div>
    );
  }
  if (feed.status === 'missing') {
    return <EmptyState title="This TV was removed" body="Pick another TV, or add it again on the TVs page." />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{feed.tvName ?? tv.name}</span>
        {feed.tvOnline ? <span className="chip chip-success">Online</span> : <span className="chip chip-danger">TV offline</span>}
        {feed.offline ? (
          <span className="chip chip-danger">
            <WifiOff size={12} /> No connection to the server
          </span>
        ) : null}
      </div>

      <VolumeControl tvId={tv.id} current={feed.settings.sound.volume} soundOn={feed.settings.sound.enabled} />

      {idle ? (
        <div className="card px-6 py-10 text-center">
          <div className="text-lg font-bold">Nothing running</div>
          <p className="mt-1 text-sm text-ink-2">Start one of today&apos;s workouts below and it will appear on the TV.</p>
        </div>
      ) : (
        <TimerView state={state} now={now} compact />
      )}

      {!idle ? (
        <div className="space-y-4">
          <div>
            <button
              className="btn btn-ghost btn-lg w-full !min-h-[3.5rem] !text-base font-extrabold"
              style={{ border: '2px solid var(--warning)' }}
              onClick={switchWarning}
              disabled={warning}
              data-testid="switch-warning"
            >
              {warning ? <Spinner /> : <BellRing size={20} />} 1 minute warning
            </button>
            <p className="mt-1.5 text-xs text-ink-3">
              {coachCount > 0
                ? `Tells the ${coachCount} coach${coachCount === 1 ? '' : 'es'} in charge of this workout's groups that a switch is 1 minute away. Nothing changes on the TV.`
                : runningSession
                  ? 'This workout has no groups with coaches yet, so nobody would be warned. Add them with Coaches on Site on the Schedule page.'
                  : "Tells the coaches in charge of this workout's groups that a switch is 1 minute away. Nothing changes on the TV."}
            </p>
          </div>
          <div>
            <button
              className="btn btn-lg w-full !min-h-[4.25rem] !text-lg font-extrabold"
              style={{ background: 'var(--warning)', color: '#000' }}
              onClick={switchGroups}
              disabled={switching}
              data-testid="switch-groups"
            >
              {switching ? <Spinner /> : <ArrowLeftRight size={22} />} Switch groups
            </button>
            <p className="mt-1.5 text-xs text-ink-3">
              {coachCount > 0
                ? `Flashes the TV and alerts the ${coachCount} coach${coachCount === 1 ? '' : 'es'} in charge of this workout's groups.`
                : runningSession
                  ? 'This workout has no groups with coaches yet, so this only flashes the TV. Add them with Coaches on Site on the Schedule page.'
                  : "Flashes the TV and alerts the coaches in charge of this workout's groups."}
            </p>
          </div>
        </div>
      ) : null}

      {!idle ? (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          <button className="btn btn-ghost btn-lg col-span-3 sm:col-span-2" onClick={() => act({ type: 'restart' })} disabled={busy}>
            <RotateCcw size={18} /> Restart
          </button>
          <button className="btn btn-ghost btn-lg" onClick={() => act({ type: 'prev' })} disabled={busy} aria-label="Previous block">
            <SkipBack size={20} />
          </button>
          {done ? (
            <span className="hidden sm:block" />
          ) : (
            <button className="btn btn-primary btn-lg" onClick={() => act({ type: running ? 'pause' : 'resume' })} disabled={busy} aria-label={running ? 'Pause' : 'Resume'}>
              {running ? <Pause size={22} /> : <Play size={22} />}
            </button>
          )}
          <button className="btn btn-ghost btn-lg" onClick={() => act({ type: 'next' })} disabled={busy || done} aria-label="Next block">
            <SkipForward size={20} />
          </button>
          <button className="btn btn-ghost btn-lg" onClick={() => act({ type: 'add', seconds: -30 })} disabled={busy || done} aria-label="Take off 30 seconds">
            <Minus size={16} /> 30s
          </button>
          <button className="btn btn-ghost btn-lg" onClick={() => act({ type: 'add', seconds: 30 })} disabled={busy || done} aria-label="Add 30 seconds">
            <Plus size={16} /> 30s
          </button>
          <button
            className="btn btn-danger btn-lg col-span-3 sm:col-span-2"
            onClick={() => {
              if (done || window.confirm('Stop the timer and clear the TV?')) void act({ type: 'stop' });
            }}
            disabled={busy}
          >
            <Square size={18} /> {done ? 'Close' : 'Stop'}
          </button>
        </div>
      ) : null}

      <section>
        <h2 className="mb-3 text-sm font-bold uppercase tracking-widest text-ink-3">Today&apos;s workouts</h2>
        {sessions.length === 0 ? (
          <EmptyState
            title="Nothing scheduled today"
            action={
              <Link href="/dashboard/schedule" className="btn btn-primary">
                Plan a workout
              </Link>
            }
          />
        ) : (
          <ul className="grid gap-3">
            {sessions.map(s => (
              <li key={s.id} className="card flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-accent">
                    {s.startTime ? formatTime(s.startTime) : 'Today'}
                    {s.totalSeconds ? ` · ${formatTotal(s.totalSeconds)}${s.hasUntimed ? '+' : ''}` : ''}
                  </div>
                  <div className="truncate text-lg font-extrabold">{s.team}</div>
                  <div className="truncate text-sm text-ink-2">{s.title}</div>
                </div>
                <button className="btn btn-primary" onClick={() => startSession(s.id)} disabled={busy}>
                  <Play size={16} /> Start
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-xs text-ink-3">
          Need another day? Use <Link className="text-accent underline" href="/dashboard/schedule">Schedule</Link> and tap <em>Start on TV</em>.
        </p>
      </section>
    </div>
  );
}
