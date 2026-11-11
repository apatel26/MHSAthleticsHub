'use client';
import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { ApiClientError, apiFetch, errorMessage } from '@/components/api';
import type { Preset, PresetFolder } from '@/lib/preset-model';

export interface PresetsData {
  /** 'not-ready' = the database has not been given the preset tables yet. */
  status: 'loading' | 'ready' | 'not-ready' | 'error';
  folders: PresetFolder[];
  presets: Preset[];
  message: string;
  reload: () => Promise<void>;
  /** Changes the list on screen straight away (for example a drag and drop), before the server has answered. */
  setPresets: Dispatch<SetStateAction<Preset[]>>;
}

type Answer = { status: 'ready'; folders: PresetFolder[]; presets: Preset[] } | { status: 'not-ready' | 'error'; message: string };

async function fetchPresets(): Promise<Answer> {
  try {
    const r = await apiFetch<{ folders: PresetFolder[]; presets: Preset[] }>('/api/presets');
    return { status: 'ready', folders: r.folders, presets: r.presets };
  } catch (e) {
    return { status: e instanceof ApiClientError && e.code === 'PRESETS_NOT_READY' ? 'not-ready' : 'error', message: errorMessage(e) };
  }
}

/** The folders and presets for the Schedule page's left panel. */
export function usePresets(): PresetsData {
  const [status, setStatus] = useState<PresetsData['status']>('loading');
  const [folders, setFolders] = useState<PresetFolder[]>([]);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [message, setMessage] = useState('');

  const show = useCallback((a: Answer) => {
    if (a.status === 'ready') {
      setFolders(a.folders);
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

  return { status, folders, presets, message, reload, setPresets };
}
