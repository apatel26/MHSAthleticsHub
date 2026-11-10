'use client';
import type { ReactNode } from 'react';
import { Clock } from 'lucide-react';
import { StartOnTv, type TvOption } from '@/components/StartOnTv';
import { formatTime } from '@/lib/time';
import { formatTotal } from '@/lib/timer/engine';
import type { SessionSummary } from '@/lib/team-sessions';

export function SessionCard({ s, tvs, actions }: { s: SessionSummary; tvs: TvOption[]; actions?: ReactNode }) {
  const shown = s.exercises.slice(0, 5);
  const more = s.exercises.length - shown.length;
  return (
    <article className="card p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <span className="chip chip-accent">
              <Clock size={12} /> {s.startTime ? formatTime(s.startTime) : 'No time set'}
            </span>
            {s.totalSeconds ? (
              <span className="chip">
                {formatTotal(s.totalSeconds)}
                {s.hasUntimed ? '+' : ''}
              </span>
            ) : null}
          </div>
          <h3 className="truncate text-xl font-extrabold">{s.team}</h3>
          <p className="truncate text-sm text-ink-2">{s.title}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StartOnTv sessionId={s.id} tvs={tvs} size="sm" />
          {actions}
        </div>
      </div>
      {shown.length ? (
        <ul className="mt-4 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          {shown.map((e, i) => (
            <li key={i} className="flex min-w-0 items-baseline gap-2">
              <span className="truncate font-medium">{e.exercise}</span>
              {e.reps ? <span className="shrink-0 text-accent">{e.reps}</span> : null}
            </li>
          ))}
          {more > 0 ? <li className="text-ink-3">+{more} more</li> : null}
        </ul>
      ) : null}
      {s.notes ? <p className="mt-3 whitespace-pre-wrap text-sm text-ink-2">{s.notes}</p> : null}
    </article>
  );
}
