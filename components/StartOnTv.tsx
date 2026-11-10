'use client';
import { useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { Play } from 'lucide-react';
import { apiFetch, errorMessage } from '@/components/api';
import { Spinner } from '@/components/ui';

export interface TvOption {
  id: string;
  name: string;
  paired: boolean;
  online: boolean;
}

/** Sends a saved workout to a TV and starts it. If several TVs exist, pick which one first. */
export function StartOnTv({ sessionId, tvs, size = 'md' }: { sessionId: string; tvs: TvOption[]; size?: 'sm' | 'md' }) {
  const usable = tvs.filter(t => t.paired);
  const [tvId, setTvId] = useState(() => (usable.find(t => t.online) ?? usable[0])?.id ?? '');
  const [busy, setBusy] = useState(false);

  if (usable.length === 0) {
    return (
      <Link href="/dashboard/tvs" className={`btn btn-ghost ${size === 'sm' ? 'btn-sm' : ''}`}>
        Connect a TV
      </Link>
    );
  }

  async function start() {
    if (busy) return;
    const tv = usable.find(t => t.id === tvId);
    setBusy(true);
    try {
      await apiFetch(`/api/tvs/${tvId}/command`, { body: { type: 'start', sessionId } });
      toast.success(`Started on ${tv?.name ?? 'the TV'}`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex items-center gap-2">
      {usable.length > 1 ? (
        <select className="input !min-h-0 !w-auto !py-1.5 text-sm" value={tvId} onChange={e => setTvId(e.target.value)} aria-label="Which TV">
          {usable.map(t => (
            <option key={t.id} value={t.id}>
              {t.name}
              {t.online ? '' : ' (offline)'}
            </option>
          ))}
        </select>
      ) : null}
      <button className={`btn btn-primary ${size === 'sm' ? 'btn-sm' : ''}`} onClick={start} disabled={busy}>
        {busy ? <Spinner /> : <Play size={size === 'sm' ? 14 : 16} />} Start on TV
      </button>
    </div>
  );
}
