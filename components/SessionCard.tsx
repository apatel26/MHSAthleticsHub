'use client';
import type { ReactNode } from 'react';
import { Clock, Users } from 'lucide-react';
import { StartOnTv, type TvOption } from '@/components/StartOnTv';
import { formatTime } from '@/lib/time';
import { formatTotal } from '@/lib/timer/engine';
import type { SessionSummary } from '@/lib/team-sessions';

/** `coaches` maps a person's id to their name, so each group can show who is in charge of it. */
export function SessionCard({ s, tvs, actions, coaches }: { s: SessionSummary; tvs: TvOption[]; actions?: ReactNode; coaches?: Record<string, string> }) {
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
      {s.groups.length ? (
        <div className="mt-3 flex flex-wrap gap-2" data-testid="session-groups">
          {s.groups.map(g => (
            <span key={g.id} className="chip !text-[0.78rem]">
              <Users size={12} /> {g.name}
              {g.coachIds.length ? `: ${g.coachIds.map(id => coaches?.[id] ?? 'Former coach').join(', ')}` : ' (no coach yet)'}
            </span>
          ))}
        </div>
      ) : null}
      {s.notes ? <p className="mt-3 whitespace-pre-wrap text-sm text-ink-2">{s.notes}</p> : null}
    </article>
  );
}
