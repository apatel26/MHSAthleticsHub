'use client';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { apiFetch, getNewestBuild, subscribeBuild } from '@/components/api';
import { BUILD_ID } from '@/lib/build-id';
import { shouldReload } from '@/lib/build-watch';

const GUARD_KEY = 'ath_tv_update';
const CHECK_MS = 5_000;
const ASK_MS = 60_000;

function readGuard(): { to: string; at: number } | null {
  try {
    const v = JSON.parse(window.localStorage.getItem(GUARD_KEY) ?? 'null') as { to?: unknown; at?: unknown } | null;
    return v && typeof v.to === 'string' && typeof v.at === 'number' ? { to: v.to, at: v.at } : null;
  } catch {
    return null;
  }
}

/**
 * Keeps a TV on the newest version without anyone touching it. Every answer from the server says which version it is
 * (components/api.ts notes it), and a TV that is signed in asks the server every second or two anyway, so a release is
 * noticed almost at once. The TV then reloads itself, but only at a quiet moment: not while a workout is running or paused,
 * and not while anyone is using the screen. It will not reload for the same version twice in ten minutes.
 *
 * `ask` is for a screen that is not polling (the PIN screen): it asks the server for the version once a minute.
 */
export function useAutoUpdate({ busy, ask }: { busy: boolean; ask: boolean }): void {
  const latest = useSyncExternalStore(subscribeBuild, getNewestBuild, () => null);
  const busyRef = useRef(busy);
  const lastTouch = useRef(0);
  useEffect(() => {
    busyRef.current = busy;
  });

  // Someone is using the screen: a key, a remote button or a tap. (A page that has only just loaded counts as "just used".)
  useEffect(() => {
    const touched = () => {
      lastTouch.current = Date.now();
    };
    touched();
    window.addEventListener('pointerdown', touched);
    window.addEventListener('keydown', touched);
    return () => {
      window.removeEventListener('pointerdown', touched);
      window.removeEventListener('keydown', touched);
    };
  }, []);

  useEffect(() => {
    if (!ask) return;
    const check = () => void apiFetch('/api/version').catch(() => undefined); // the answer's header is what is noted
    check();
    const id = setInterval(check, ASK_MS);
    return () => clearInterval(id);
  }, [ask]);

  useEffect(() => {
    if (!latest || latest === BUILD_ID) return;
    const decide = () => {
      const now = Date.now();
      if (!shouldReload({ running: BUILD_ID, latest, busy: busyRef.current, quietMs: now - lastTouch.current, lastReload: readGuard(), now })) return;
      try {
        window.localStorage.setItem(GUARD_KEY, JSON.stringify({ to: latest, at: now }));
      } catch {
        /* a blocked store only loses the loop guard */
      }
      window.location.reload();
    };
    decide();
    const id = setInterval(decide, CHECK_MS);
    return () => clearInterval(id);
  }, [latest]);
}
