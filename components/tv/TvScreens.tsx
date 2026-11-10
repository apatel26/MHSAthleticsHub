'use client';
import { useEffect, useState, type FormEvent } from 'react';
import Image from 'next/image';
import { Play } from 'lucide-react';
import { apiFetch, errorMessage } from '@/components/api';
import { Spinner } from '@/components/ui';
import { APP_TZ, formatTime } from '@/lib/time';
import { formatTotal } from '@/lib/timer/engine';
import type { TvInfo } from '@/components/useTvFeed';

/** Shown on a TV that has not been paired yet. A coach creates the TV in the dashboard and reads out the PIN. */
export function PairScreen({ onPaired }: { onPaired: () => void }) {
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const digits = pin.replace(/\D/g, '').slice(0, 8);
  const pretty = digits.length > 4 ? `${digits.slice(0, 4)} ${digits.slice(4)}` : digits;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || digits.length !== 8) return;
    setBusy(true);
    setError('');
    try {
      await apiFetch('/api/tv/pair', { body: { pin: digits } });
      onPaired();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <div className="tv items-center justify-center px-6 py-10 text-center">
      <Image src="/logo.png" alt="MHS Athletics Hub" width={960} height={640} priority className="mb-8 h-auto w-[min(70vw,34rem)]" />
      <h1 className="text-3xl font-extrabold sm:text-5xl">Connect this screen</h1>
      <p className="mt-3 max-w-xl text-ink-2 sm:text-lg">
        On your phone, open <strong className="text-ink">Athletics Hub → TVs</strong>, add this TV, and type the 8-digit PIN it shows.
      </p>
      <form onSubmit={submit} className="mt-8 flex w-full max-w-md flex-col items-center gap-4">
        <input
          className="input !min-h-[4.5rem] text-center !text-4xl font-bold tracking-[0.25em]"
          inputMode="numeric"
          autoComplete="off"
          autoFocus
          value={pretty}
          onChange={e => setPin(e.target.value)}
          placeholder="0000 0000"
          aria-label="Pairing PIN"
        />
        <div role="alert" aria-live="polite" className={error ? 'text-danger' : 'sr-only'}>
          {error}
        </div>
        <button className="btn btn-primary btn-lg w-full" disabled={busy || digits.length !== 8}>
          {busy ? <Spinner /> : null}
          {busy ? 'Connecting…' : 'Connect'}
        </button>
      </form>
    </div>
  );
}

const FALLBACK = [{ kind: 'quote' as const, text: 'Earn it every rep.', author: '' }];

/** What the TV shows between workouts: the clock, a rotating quote or message, and today's team sessions. */
export function IdleScreen({ info, now, onStart, starting }: { info: TvInfo | null; now: number; onStart: (id: string) => void; starting: string | null }) {
  const messages = info && info.messages.length ? info.messages : FALLBACK;
  const [i, setI] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setI(n => n + 1), 12_000);
    return () => clearInterval(id);
  }, []);
  const msg = messages[i % messages.length];

  const d = new Date(now);
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: APP_TZ });
  const date = d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: APP_TZ });
  const sessions = info?.sessions ?? [];

  return (
    <div className="tv">
      <header className="flex items-start justify-between gap-4 px-[3vmin] pt-[2.5vmin]">
        <Image src="/logo-sm.png" alt="MHS Athletics Hub" width={480} height={320} className="h-auto w-[min(30vw,22rem)]" />
        <div className="text-right">
          <div className="tv-exercise !text-[max(2rem,9vmin)]">{time}</div>
          <div className="tv-meta">{date}</div>
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center px-[5vmin] text-center">
        <div key={`${i}-${msg.text}`} className="tv-fade max-w-[90vw]">
          <p className={msg.kind === 'quote' ? 'tv-exercise !font-semibold italic' : 'tv-exercise'}>
            {msg.kind === 'quote' ? `“${msg.text}”` : msg.text}
          </p>
          {msg.author ? <p className="tv-reps mt-[2vmin] !text-ink-2">— {msg.author}</p> : null}
        </div>
      </main>

      <footer className="px-[3vmin] pb-[3vmin]">
        {sessions.length === 0 ? (
          <p className="tv-meta text-center">Nothing scheduled today.</p>
        ) : (
          <>
            <p className="tv-meta mb-[1.2vmin] font-bold uppercase tracking-widest">Today</p>
            <ul className="grid gap-[1.6vmin] sm:grid-cols-2 xl:grid-cols-3">
              {sessions.slice(0, 6).map((s, idx) => (
                <li key={s.id}>
                  <button
                    onClick={() => onStart(s.id)}
                    disabled={starting !== null}
                    className="card flex w-full items-center justify-between gap-4 p-[2vmin] text-left transition hover:border-accent focus-visible:border-accent disabled:opacity-60"
                  >
                    <span className="min-w-0">
                      <span className="tv-meta block !text-accent">
                        {s.startTime ? formatTime(s.startTime) : 'Today'}
                        {s.totalSeconds ? ` · ${formatTotal(s.totalSeconds)}${s.hasUntimed ? '+' : ''}` : ''}
                      </span>
                      <span className="block truncate text-[max(1.1rem,3.4vmin)] font-extrabold">{s.team}</span>
                      <span className="tv-meta block truncate">{s.title}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2 rounded-full bg-accent px-[2vmin] py-[1vmin] font-bold text-accent-ink">
                      {starting === s.id ? <Spinner /> : <Play size={18} />}
                      <span className="hidden text-[max(0.85rem,2.2vmin)] sm:inline">Start{idx < 9 ? ` (${idx + 1})` : ''}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </footer>
    </div>
  );
}
