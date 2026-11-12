'use client';
import { useCallback, useEffect, useState } from 'react';
import { ApiClientError, apiFetch, errorMessage } from '@/components/api';
import type { GroupPreset } from '@/lib/group-preset-model';

export interface GroupPresetsData {
  /** 'not-ready' = the database has not been given the coach preset table yet (everything else still works). */
  status: 'loading' | 'ready' | 'not-ready' | 'error';
  presets: GroupPreset[];
  message: string;
  reload: () => Promise<void>;
}

type Answer = { status: 'ready'; presets: GroupPreset[] } | { status: 'not-ready' | 'error'; message: string };

async function fetchPresets(): Promise<Answer> {
  try {
    const r = await apiFetch<{ presets: GroupPreset[] }>('/api/group-presets');
    return { status: 'ready', presets: r.presets };
  } catch (e) {
    return { status: e instanceof ApiClientError && e.code === 'GROUP_PRESETS_NOT_READY' ? 'not-ready' : 'error', message: errorMessage(e) };
  }
}

/** The saved coach presets shown on the left of "Coaches on Site". Loaded when the window opens. */
export function useGroupPresets(): GroupPresetsData {
  const [status, setStatus] = useState<GroupPresetsData['status']>('loading');
  const [presets, setPresets] = useState<GroupPreset[]>([]);
  const [message, setMessage] = useState('');

  const show = useCallback((a: Answer) => {
    if (a.status === 'ready') {
      setPresets(a.presets);
      setMessage('');
    } else {
      setMessage(a.message);
    }
    setStatus(a.status);
  }, []);

  const reload = useCallback(async () => show(await fetchPresets()), [show]);

  useEffect(() => {
    let alive = true;
    void fetchPresets().then(a => alive && show(a));
    return () => {
      alive = false;
    };
  }, [show]);

  return { status, presets, message, reload };
}
