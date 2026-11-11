'use client';
import { useEffect, useState, type FormEvent } from 'react';
import Image from 'next/image';
import { Play } from 'lucide-react';
import { apiFetch, errorMessage } from '@/components/api';
import { Spinner } from '@/components/ui';
import { APP_TZ, formatClockCountdown, formatTime, secondsUntilToday } from '@/lib/time';
import { formatTotal } from '@/lib/timer/engine';
import type { CSSProperties } from 'react';
import type { TvInfo } from '@/components/useTvFeed';
import type { SessionSummary } from '@/lib/session-summary';
import { TEXT_SCALE, type TvSettings } from '@/lib/tv-settings';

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

/** The next workout today that has a start time still ahead of us, and how many seconds until it starts. */
function nextUp(sessions: SessionSummary[], now: number): { s: SessionSummary; secs: number } | null {
  let best: { s: SessionSummary; secs: number } | null = null;
  for (const s of sessions) {
    if (!s.startTime) continue;
    const secs = secondsUntilToday(now, s.startTime);
    if (secs > 0 && (!best || secs < best.secs)) best = { s, secs };
  }
  return best;
}

/** What the TV shows between workouts. Every part (clock, quotes, today's sessions...) is a per-TV setting. */
export function IdleScreen({ info, now, onStart, starting, settings, canStart }: { info: TvInfo | null; now: number; onStart: (id: string) => void; starting: string | null; settings: TvSettings; canStart: boolean }) {
  const idle = settings.idle;
  // Only quotes/messages the coaches actually added (there is no built-in quote). Every active one shows on every TV
  // unless it was hidden on this TV, so a quote added later appears on its own.
  const messages = idle.showQuotes ? (info?.messages ?? []).filter(m => !idle.hiddenQuoteIds.includes(m.id)) : [];
  const [i, setI] = useState(0);
  const idsKey = messages.map(m => m.id).join(',');
  const [seenKey, setSeenKey] = useState(idsKey);
  if (idsKey !== seenKey) {
    // A quote was just added: jump straight to the newest one instead of waiting for its turn in the rotation.
    const before = new Set(seenKey.split(',').filter(Boolean));
    let fresh = -1;
    messages.forEach((m, idx) => {
      if (!before.has(m.id)) fresh = idx;
    });
    setSeenKey(idsKey);
    if (fresh >= 0 && before.size > 0) setI(fresh);
  }
  useEffect(() => {
    const id = setInterval(() => setI(n => n + 1), idle.quoteSeconds * 1000);
    return () => clearInterval(id);
  }, [idle.quoteSeconds]);
  const msg = messages.length ? messages[i % messages.length] : null;

  const d = new Date(now);
  const time = d.toLocaleTimeString('en-US', { hour: idle.clock24h ? '2-digit' : 'numeric', minute: '2-digit', hour12: !idle.clock24h, timeZone: APP_TZ });
  const date = d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: APP_TZ });
  const sessions = idle.showSessions ? (info?.sessions ?? []) : [];
  const upcoming = idle.showCountdown ? nextUp(info?.sessions ?? [], now) : null;
  const style = { '--tv-scale': TEXT_SCALE[settings.textScale], ...(settings.accent ? { '--accent': settings.accent } : {}) } as CSSProperties;

  return (
    <div className="tv" data-bg={settings.background} style={style}>
      <header className="flex items-start justify-between gap-4 px-[3vmin] pt-[2.5vmin]">
        {idle.showLogo ? <Image src="/logo-sm.png" alt="MHS Athletics Hub" width={480} height={320} className="h-auto w-[min(30vw,22rem)]" /> : <span />}
        <div className="text-right">
          {idle.showClock ? <div className="tv-exercise">{time}</div> : null}
          {idle.showDate ? <div className="tv-meta">{date}</div> : null}
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center px-[5vmin] text-center">
        {msg ? (
          <div key={`${i}-${msg.id}`} className="tv-fade max-w-[90vw]">
            <p className={msg.kind === 'quote' ? 'tv-exercise !font-semibold italic' : 'tv-exercise'}>{msg.kind === 'quote' ? `“${msg.text}”` : msg.text}</p>
            {msg.author ? <p className="tv-reps mt-[2vmin] !text-ink-2">— {msg.author}</p> : null}
          </div>
        ) : null}
      </main>

      <footer className="px-[3vmin] pb-[3vmin]">
        {upcoming ? (
          <div className="mb-[2.4vmin] flex flex-wrap items-baseline justify-center gap-x-[2vmin] text-center" data-testid="idle-countdown">
            <span className="tv-meta font-bold uppercase tracking-widest">Next up · {upcoming.s.team}</span>
            <span className="text-[max(1.4rem,5vmin)] font-extrabold tabular-nums text-accent">{formatClockCountdown(upcoming.secs)}</span>
          </div>
        ) : null}
        {!idle.showSessions ? null : sessions.length === 0 ? (
          <p className="tv-meta text-center">Nothing scheduled today.</p>
        ) : (
          <>
            <p className="tv-meta mb-[1.2vmin] font-bold uppercase tracking-widest">Today</p>
            <ul className="grid gap-[1.6vmin] sm:grid-cols-2 xl:grid-cols-3">
              {sessions.slice(0, 6).map((s, idx) => (
                <li key={s.id}>
                  <button
                    onClick={() => onStart(s.id)}
                    disabled={starting !== null || !canStart}
                    className="card flex w-full items-center justify-between gap-4 p-[2vmin] text-left transition hover:border-accent focus-visible:border-accent disabled:cursor-default disabled:opacity-100"
                  >
                    <span className="min-w-0">
                      <span className="tv-meta block !text-accent">
                        {s.startTime ? formatTime(s.startTime) : 'Today'}
                        {s.totalSeconds ? ` · ${formatTotal(s.totalSeconds)}${s.hasUntimed ? '+' : ''}` : ''}
                      </span>
                      <span className="block truncate text-[max(1.1rem,3.4vmin)] font-extrabold">{s.team}</span>
                      <span className="tv-meta block truncate">{s.title}</span>
                    </span>
                    {canStart ? (
                      <span className="flex shrink-0 items-center gap-2 rounded-full bg-accent px-[2vmin] py-[1vmin] font-bold text-accent-ink">
                        {starting === s.id ? <Spinner /> : <Play size={18} />}
                        <span className="hidden text-[max(0.85rem,2.2vmin)] sm:inline">Start{idx < 9 ? ` (${idx + 1})` : ''}</span>
                      </span>
                    ) : null}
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
