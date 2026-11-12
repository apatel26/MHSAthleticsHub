'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { toast } from 'sonner';
import { ArrowLeftRight, Maximize, Pause, Play, RotateCcw, SkipBack, SkipForward, Square, Volume2, WifiOff } from 'lucide-react';
import { audioRunning, playTone, unlockAudio } from '@/components/audio';
import { errorMessage } from '@/components/api';
import { useAutoUpdate } from '@/components/useAutoUpdate';
import { useBeeps, useTick, useTvFeed, useTvInfo } from '@/components/useTvFeed';
import { TimerView } from '@/components/tv/TimerView';
import { IdleScreen, PairScreen } from '@/components/tv/TvScreens';
import { completedAt, resolve } from '@/lib/timer/engine';
import type { ClientCommand } from '@/lib/timer/schema';

/** How long the "SWITCH GROUPS" banner stays on the TV after a coach presses the button on their phone. */
const SWITCH_SHOW_MS = 12_000;

export function TvClient() {
  const { feed, serverNow, send, refresh } = useTvFeed({ kind: 'device' });
  const paired = feed.status === 'ready';
  const settings = feed.settings;
  const info = useTvInfo(paired);
  useTick(100);

  const [soundOn, setSoundOn] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [starting, setStarting] = useState<string | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const state = feed.state;
  const running = state.status === 'running';
  // "Workout complete" stays up for a while (a per-TV setting), then the TV goes back to its idle screen on its own.
  const viewNow = serverNow();
  const finishedAt = completedAt(state, viewNow);
  const returnInMs = finishedAt === null ? null : Math.max(0, finishedAt + settings.complete.seconds * 1000 - viewNow);
  const showingTimer = state.status !== 'idle' && returnInMs !== 0;
  // A coach pressed "Switch groups" on their phone: flash a banner for a few seconds.
  const signalAt = state.signal?.at ?? null;
  const switching = signalAt !== null && viewNow - signalAt < SWITCH_SHOW_MS;
  // playTone() itself does nothing while the browser still has audio locked, so beeps can stay enabled.
  useBeeps(state, serverNow, paired, settings.sound);
  // After a release the TV reloads itself (never mid-workout, never while someone is using it). The PIN screen does not poll
  // the server, so it asks for the version itself.
  useAutoUpdate({ busy: state.status === 'running' || state.status === 'paused', ask: !paired });

  // Latest volume for the "Switch groups" alarm below (that effect does not restart when the volume changes).
  const volume = settings.sound.volume;
  const soundEnabled = settings.sound.enabled;
  const volumeRef = useRef(volume);
  useEffect(() => {
    volumeRef.current = volume;
  });
  // When a coach changes the volume (phone remote or Customize), beep once at the new level so they can hear it.
  const lastVolume = useRef<number | null>(null);
  useEffect(() => {
    if (!paired) return;
    if (lastVolume.current === null) {
      lastVolume.current = volume; // first value after connecting: nothing changed, stay quiet
      return;
    }
    if (lastVolume.current !== volume) {
      lastVolume.current = volume;
      if (soundEnabled) playTone('tick', volume / 100);
    }
  }, [paired, volume, soundEnabled]);

  // A new "Switch groups" press plays a loud alarm once. A press that happened before this page loaded stays silent.
  const lastSignal = useRef<number | null>(null);
  useEffect(() => {
    if (!paired || signalAt === null || lastSignal.current === signalAt) return;
    lastSignal.current = signalAt;
    if (soundEnabled && serverNow() - signalAt < SWITCH_SHOW_MS) playTone('switch', volumeRef.current / 100);
  }, [paired, signalAt, soundEnabled, serverNow]);

  // Browsers keep audio locked until a key press or click. The first one unlocks it for good, silently: it must never beep
  // by itself (typing a PIN, pressing a remote button or tapping an idle TV used to play a loud "sound works" tick).
  // The phone remote's "Test sound" button and the volume slider are how a coach checks that sound works.
  useEffect(() => {
    const unlock = () => {
      if (unlockAudio()) {
        window.removeEventListener('pointerdown', unlock);
        window.removeEventListener('keydown', unlock);
      }
    };
    unlockAudio(); // succeeds straight away on browsers/kiosks that allow autoplay
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    // The banner follows the real audio state, so it disappears as soon as sound is actually available.
    const id = setInterval(() => setSoundOn(audioRunning()), 500);
    return () => {
      clearInterval(id);
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  // Keep the screen awake while the TV page is open (supported by modern Chrome; ignored elsewhere).
  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null;
    let cancelled = false;
    const acquire = async () => {
      try {
        if (cancelled || document.hidden || !settings.keepAwake || !('wakeLock' in navigator)) return;
        lock = await (navigator as Navigator & { wakeLock: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock.request('screen');
      } catch {
        /* denied or unsupported: the TV simply may dim, which is a device setting */
      }
    };
    void acquire();
    const onVisible = () => document.visibilityState === 'visible' && void acquire();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      void lock?.release().catch(() => undefined);
    };
  }, [settings.keepAwake]);

  useEffect(() => {
    const onChange = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen?.();
    else void document.documentElement.requestFullscreen?.().catch(() => undefined);
  }, []);

  const run = useCallback(
    async (cmd: ClientCommand) => {
      try {
        await send(cmd);
      } catch (e) {
        toast.error(errorMessage(e));
      }
    },
    [send],
  );

  const start = useCallback(
    async (sessionId: string) => {
      setStarting(sessionId);
      try {
        await send({ type: 'start', sessionId });
      } catch (e) {
        toast.error(errorMessage(e));
      } finally {
        setStarting(null);
      }
    },
    [send],
  );

  const poke = useCallback(() => {
    setControlsVisible(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => {
      setControlsVisible(false);
      setConfirmStop(false);
    }, settings.controls.hideAfterSeconds * 1000);
  }, [settings.controls.hideAfterSeconds]);

  useEffect(() => () => hideTimer.current && clearTimeout(hideTimer.current), []);

  // Keyboard / TV-remote shortcuts.
  useEffect(() => {
    if (!paired) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.tagName === 'INPUT') return;
      poke();
      const idle = !showingTimer; // also true once a finished workout has timed out back to the idle screen
      if (idle && settings.controls.allowOnTv && /^[1-9]$/.test(e.key)) {
        const s = info?.sessions[Number(e.key) - 1];
        if (s) void start(s.id);
        return;
      }
      if (e.key === 'f' || e.key === 'F') return toggleFullscreen();
      if (idle || !settings.controls.allowOnTv) return;
      if (e.key === ' ' || e.key === 'k') {
        e.preventDefault();
        void run({ type: state.status === 'paused' ? 'resume' : 'pause' });
      } else if (e.key === 'ArrowRight') void run({ type: 'next' });
      else if (e.key === 'ArrowLeft') void run({ type: 'prev' });
      else if (e.key === '+' || e.key === '=') void run({ type: 'add', seconds: 30 });
      else if (e.key === '-') void run({ type: 'add', seconds: -30 });
      else if (e.key === 'r' || e.key === 'R') void run({ type: 'restart' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [paired, state.status, showingTimer, info, run, start, poke, toggleFullscreen, settings.controls.allowOnTv]);

  if (feed.status === 'loading') {
    return (
      <div className="tv items-center justify-center">
        <Image src="/logo.png" alt="MHS Athletics Hub" width={960} height={640} priority className="h-auto w-[min(60vw,30rem)] animate-pulse" />
      </div>
    );
  }
  if (feed.status === 'unpaired') return <PairScreen onPaired={refresh} />;
  if (feed.status === 'missing') {
    return (
      <div className="tv items-center justify-center px-6 text-center">
        <p className="tv-exercise">This screen was removed.</p>
      </div>
    );
  }

  const now = serverNow();
  const pos = resolve(state, now);
  const done = !!pos?.done;

  const status = feed.offline ? (
    <span className="chip chip-danger" title="Cannot reach the server. The timer keeps running.">
      <WifiOff size={14} /> Offline
    </span>
  ) : null;

  return (
    <div onPointerMove={poke} onPointerDown={poke} className="relative">
      {showingTimer ? (
        <TimerView state={state} now={now} settings={settings} rightSlot={status} returnInMs={returnInMs} />
      ) : (
        <IdleScreen info={info} now={now} onStart={start} starting={starting} settings={settings} canStart={settings.controls.allowOnTv} />
      )}

      {switching ? (
        <div role="alert" data-testid="tv-switch" className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-[4vmin]">
          <div className="tv-switch flex flex-col items-center gap-[2.4vmin] rounded-[4vmin] border-[1vmin] border-accent bg-bg px-[8vmin] py-[6vmin] text-center shadow-2xl">
            <ArrowLeftRight className="text-accent" style={{ width: '14vmin', height: '14vmin' }} />
            <div className="text-[max(2.5rem,13vmin)] font-black uppercase leading-none tracking-tight">Switch groups</div>
            <div className="tv-meta">Move to your next station now</div>
          </div>
        </div>
      ) : null}

      {!soundOn ? (
        <div className="pointer-events-none fixed bottom-3 left-3 z-20 flex items-center gap-2 rounded-full bg-black/70 px-4 py-2 text-sm text-ink">
          <Volume2 size={16} /> Press any key or click once to turn sound on
        </div>
      ) : null}

      {settings.controls.showFullscreenButton && !fullscreen ? (
        <button
          className="btn btn-primary tv-attention fixed left-1/2 top-[2vmin] z-40 -translate-x-1/2 gap-[1.4vmin] !min-h-0 !rounded-[2vmin] !px-[4.5vmin] !py-[2.4vmin] !text-[max(1.25rem,4.2vmin)] font-extrabold shadow-2xl"
          onClick={toggleFullscreen}
          aria-label="Full screen"
          title="Full screen (press Esc to exit)"
          data-testid="fullscreen-button"
        >
          <Maximize style={{ width: '4.8vmin', height: '4.8vmin', minWidth: 20, minHeight: 20 }} /> Full screen
        </button>
      ) : null}

      {showingTimer && settings.controls.allowOnTv ? (
        <div
          className={`fixed inset-x-0 bottom-0 z-30 flex justify-center px-3 pb-4 transition-all duration-300 ${controlsVisible || state.status === 'paused' || done ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-6 opacity-0'}`}
        >
          <div className="card flex flex-wrap items-center justify-center gap-2 bg-bg-2 p-2 shadow-2xl">
            <button className="btn btn-ghost btn-lg" onClick={() => run({ type: 'restart' })} aria-label="Restart workout">
              <RotateCcw size={22} />
            </button>
            <button className="btn btn-ghost btn-lg" onClick={() => run({ type: 'prev' })} aria-label="Previous block">
              <SkipBack size={22} />
            </button>
            {done ? null : (
              <button className="btn btn-primary btn-lg min-w-[8rem]" onClick={() => run({ type: running ? 'pause' : 'resume' })}>
                {running ? <Pause size={22} /> : <Play size={22} />} {running ? 'Pause' : 'Resume'}
              </button>
            )}
            <button className="btn btn-ghost btn-lg" onClick={() => run({ type: 'next' })} aria-label="Next block" disabled={done}>
              <SkipForward size={22} />
            </button>
            <button className="btn btn-ghost btn-lg" onClick={() => run({ type: 'add', seconds: 30 })} disabled={done}>
              +30s
            </button>
            <button
              className={`btn btn-lg ${confirmStop ? 'btn-danger' : 'btn-ghost'}`}
              onClick={() => {
                if (confirmStop || done) {
                  setConfirmStop(false);
                  void run({ type: 'stop' });
                } else {
                  setConfirmStop(true);
                  poke();
                }
              }}
            >
              <Square size={20} /> {confirmStop ? 'Tap again to stop' : done ? 'Close' : 'Stop'}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
