'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Tv } from 'lucide-react';
import { apiFetch } from '@/components/api';

interface TvLite {
  id: string;
  name: string;
  paired: boolean;
  online: boolean;
}

/** The "Screens" cards on the Today page. Starts from what the server rendered, then keeps Online/Offline fresh by itself. */
export function LiveTvList({ initial }: { initial: TvLite[] }) {
  const [tvs, setTvs] = useState(initial);

  const refresh = useCallback(async () => {
    try {
      const r = await apiFetch<{ tvs: TvLite[] }>('/api/tvs');
      setTvs(r.tvs.map(t => ({ id: t.id, name: t.name, paired: t.paired, online: t.online })));
    } catch {
      /* keep what we have */
    }
  }, []);

  useEffect(() => {
    const id = setInterval(() => !document.hidden && void refresh(), 3_000);
    const onVisible = () => !document.hidden && void refresh(); // catch up the moment the tab comes back
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh]);

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {tvs.map(t => (
        <Link key={t.id} href={`/dashboard/control?tv=${t.id}`} className="card flex items-center justify-between gap-3 p-4 transition hover:border-accent">
          <span className="flex items-center gap-3">
            <Tv size={20} className="text-accent" />
            <span className="font-semibold">{t.name}</span>
          </span>
          {!t.paired ? <span className="chip">Waiting for PIN</span> : t.online ? <span className="chip chip-success">Online</span> : <span className="chip chip-danger">Offline</span>}
        </Link>
      ))}
    </div>
  );
}
