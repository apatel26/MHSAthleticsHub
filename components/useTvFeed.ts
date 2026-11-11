'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, ApiClientError } from '@/components/api';
import { playTone } from '@/components/audio';
import { beepsBetween, IDLE_STATE, resolve, type TimerState } from '@/lib/timer/engine';
import type { ClientCommand } from '@/lib/timer/schema';
import type { SessionSummary } from '@/lib/session-summary';
import { DEFAULT_TV_SETTINGS, type TvSettings } from '@/lib/tv-settings';

export type FeedMode = { kind: 'device' } | { kind: 'user'; tvId: string };

export interface Feed {
  status: 'loading' | 'ready' | 'unpaired' | 'missing';
  /** True after several failed polls. The timer keeps running locally from its last known state. */
  offline: boolean;
  state: TimerState;
  tvName: string | null;
  tvOnline: boolean | null;
  settings: TvSettings;
}

interface StateResponse {
  serverNow: number;
  state: TimerState;
  tv?: { name: string; online?: boolean };
  settings?: TvSettings;
}

// While a workout runs every screen polls each second so pauses and skips appear instantly. When nothing is running
// there is no hurry, so polling slows to every 2 seconds (every 5 when the tab is hidden) to keep an always-on TV's load down.
const POLL_ACTIVE_MS = 1000;
const POLL_IDLE_MS = 2000;
const POLL_HIDDEN_MS = 5000;
const OFFLINE_AFTER_FAILURES = 3;

/**
 * Polls the server for timer state about once a second and keeps a clock offset so every screen
 * agrees on "now" to within a few milliseconds, even if a device's own clock is wrong.
 * `mode.device` is the TV (paired-device cookie); `mode.user` is a signed-in phone controlling a TV.
 */
export function useTvFeed(mode: FeedMode) {
  const tvId = mode.kind === 'user' ? mode.tvId : null;
  const stateUrl = tvId ? `/api/tvs/${tvId}/state` : '/api/tv/state';
  const commandUrl = tvId ? `/api/tvs/${tvId}/command` : '/api/tv/command';

  const [feed, setFeed] = useState<Feed>({ status: 'loading', offline: false, state: IDLE_STATE, tvName: null, tvOnline: null, settings: DEFAULT_TV_SETTINGS });
  const offset = useRef(0); // serverNow - clientNow, in ms
  const bestRtt = useRef(5000);
  const failures = useRef(0);
  const active = useRef(false); // true while a workout is running or paused

  const serverNow = useCallback(() => Date.now() + offset.current, []);

  const absorb = useCallback((resp: StateResponse, sentAt: number, receivedAt: number) => {
    const rtt = receivedAt - sentAt;
    // Prefer low-latency samples (their midpoint estimate is the most accurate), but let the bound relax
    // slowly so the offset can still follow the device clock if the network gets permanently slower.
    bestRtt.current = Math.min(bestRtt.current * 1.01 + 1, 5000);
    if (rtt <= bestRtt.current * 1.5 + 20) {
      offset.current = resp.serverNow - (sentAt + rtt / 2);
      bestRtt.current = Math.min(bestRtt.current, rtt);
    }
    failures.current = 0;
    active.current = resp.state.status === 'running' || resp.state.status === 'paused';
    setFeed(prev => {
      const tvName = resp.tv?.name ?? prev.tvName;
      const tvOnline = resp.tv?.online ?? null;
      const settings = resp.settings ?? prev.settings;
      const same =
        prev.status === 'ready' && !prev.offline && prev.state.version === resp.state.version &&
        prev.tvName === tvName && prev.tvOnline === tvOnline && JSON.stringify(prev.settings) === JSON.stringify(settings);
      return same ? prev : { status: 'ready', offline: false, state: resp.state, tvName, tvOnline, settings };
    });
  }, []);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;

    const tick = async () => {
      if (stopped) return;
      const sentAt = Date.now();
      let next = document.hidden ? POLL_HIDDEN_MS : POLL_IDLE_MS;
      try {
        const resp = await apiFetch<StateResponse>(stateUrl);
        if (stopped) return;
        absorb(resp, sentAt, Date.now());
        if (!document.hidden && active.current) next = POLL_ACTIVE_MS;
      } catch (e) {
        if (stopped) return;
        if (e instanceof ApiClientError && e.status === 401) {
          if (e.code === 'NOT_PAIRED') {
            setFeed(f => ({ ...f, status: 'unpaired', offline: false }));
            return; // stop polling; pairing reloads the page
          }
          // A phone's sign-in expired: deliberate full page load clears everything.
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination
          window.location.href = '/login';
          return;
        }
        if (e instanceof ApiClientError && e.status === 404) {
          setFeed(f => ({ ...f, status: 'missing' }));
          return;
        }
        failures.current += 1;
        if (failures.current >= OFFLINE_AFTER_FAILURES) setFeed(f => (f.offline ? f : { ...f, offline: true }));
        next = Math.min(1000 * failures.current, 5000); // back off a little while the connection is down
      }
      timer = setTimeout(tick, next);
    };
    void tick();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [stateUrl, absorb]);

  /** After pairing the page reloads so every hook starts clean with the new device cookie. */
  const refresh = useCallback(() => window.location.reload(), []);

  const send = useCallback(
    async (cmd: ClientCommand): Promise<TimerState> => {
      const sentAt = Date.now();
      const resp = await apiFetch<StateResponse>(commandUrl, { body: cmd });
      absorb(resp, sentAt, Date.now());
      return resp.state;
    },
    [commandUrl, absorb],
  );

  return { feed, serverNow, send, refresh };
}

export interface TvInfo {
  today: string;
  sessions: SessionSummary[];
  messages: { id: string; kind: 'quote' | 'message'; text: string; author: string }[];
}

/** How often the idle screen re-checks today's sessions and quotes. Short enough that a new quote shows up almost as soon as it is added. */
const INFO_POLL_MS = 10_000;

/** Today's sessions and rotating messages for the TV's idle screen (polled every 10s, so new quotes appear quickly). */
export function useTvInfo(enabled: boolean): TvInfo | null {
  const [info, setInfo] = useState<TvInfo | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    const load = async () => {
      try {
        const r = await apiFetch<TvInfo>('/api/tv/info');
        if (!stopped) setInfo({ today: r.today, sessions: r.sessions, messages: r.messages });
      } catch {
        /* keep showing the last good info */
      }
    };
    void load();
    const id = setInterval(load, INFO_POLL_MS);
    return () => {
      stopped = true;
      clearInterval(id);
    };
  }, [enabled]);
  return info;
}

/** Re-render about every `ms` milliseconds (drives the countdown). */
export function useTick(ms = 100): void {
  const [, set] = useState(0);
  useEffect(() => {
    const id = setInterval(() => set(n => (n + 1) % 1_000_000), ms);
    return () => clearInterval(id);
  }, [ms]);
}

/**
 * Plays the 10-second beep, a tick on each of the last five seconds, and a long tone when a step ends.
 * Runs on its own 50ms timer (not React renders) so beeps land on the second even if rendering is busy.
 */
export function useBeeps(state: TimerState, serverNow: () => number, enabled: boolean, sound: TvSettings['sound'] = DEFAULT_TV_SETTINGS.sound): void {
  const stateRef = useRef(state);
  const soundRef = useRef(sound);
  useEffect(() => {
    stateRef.current = state; // the 50ms timer below reads the latest state without restarting
    soundRef.current = sound;
  });
  useEffect(() => {
    if (!enabled) return;
    type Prev = { version: number; index: number; remaining: number | null; done: boolean };
    let prev: Prev | null = null;
    const id = setInterval(() => {
      const s = stateRef.current;
      if (s.status !== 'running') {
        prev = null;
        return;
      }
      const pos = resolve(s, serverNow());
      if (!pos) {
        prev = null;
        return;
      }
      const cur: Prev = { version: s.version, index: pos.index, remaining: pos.remainingMs, done: pos.done };
      // A command (skip, restart, add time...) bumps `version`: re-baseline instead of beeping for the jump.
      if (prev && prev.version === cur.version && !prev.done) {
        if (cur.index === prev.index && !cur.done) {
          if (cur.remaining !== null && prev.remaining !== null) {
            const beeps = beepsBetween(s.steps[cur.index], prev.remaining, cur.remaining);
            const snd = soundRef.current;
            const pick = beeps[beeps.length - 1];
            if (pick && snd.enabled && (pick === 'ten' ? snd.tenSecond : snd.countdown)) playTone(pick, snd.volume / 100);
          }
        } else if (prev.remaining !== null && prev.remaining <= 1500) {
          if (soundRef.current.enabled && soundRef.current.endTone) playTone('end', soundRef.current.volume / 100); // the step ran out (either moved on to the next one, or the workout finished)
        }
      }
      prev = cur;
    }, 50);
    return () => clearInterval(id);
  }, [enabled, serverNow]);
}
