'use client';
import type { ReactNode } from 'react';
import { Pause } from 'lucide-react';
import { formatCountdown, formatElapsed, formatTotal, resolve, type Step, type TimerState } from '@/lib/timer/engine';

const KIND_LABEL: Record<Step['kind'], string> = { prep: 'Get ready', work: 'Work', rest: 'Rest', other: 'Up next' };

/** The big timer: countdown, current exercise and reps in huge type, what is next, and progress. */
export function TimerView({ state, now, compact = false, rightSlot }: { state: TimerState; now: number; compact?: boolean; rightSlot?: ReactNode }) {
  const pos = resolve(state, now);
  if (!pos) return null;

  const done = pos.done;
  const step = state.steps[pos.index];
  const paused = state.status === 'paused';
  const timed = pos.remainingMs !== null;
  const remaining = pos.remainingMs ?? 0;
  const total = timed ? pos.elapsedMs + remaining : 0;
  const pct = timed && total > 0 ? Math.min(100, (pos.elapsedMs / total) * 100) : 0;
  const urgent = timed && !paused && !done && remaining <= 5000;
  const next = done ? undefined : state.steps[pos.index + 1];

  let workoutRemaining: number | null = null;
  if (!done) {
    let secs = timed ? remaining / 1000 : 0;
    let known = timed;
    for (let i = pos.index + 1; i < state.steps.length; i++) {
      if (state.steps[i].manual) known = false;
      else secs += state.steps[i].seconds;
    }
    workoutRemaining = known ? secs : null;
  }

  const hasExercise = !!(step?.exercise || step?.reps || step?.notes);
  const header = (
    <header className="flex flex-wrap items-center justify-between gap-3 px-[3vmin] pt-[2.5vmin]">
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <span className="chip chip-accent !text-[max(0.75rem,1.9vmin)]">{state.team}</span>
        <span className="tv-meta truncate font-semibold !text-ink">{state.title}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {!done &&
          step.rounds.map((r, i) => (
            <span key={i} className="chip !text-[max(0.75rem,1.9vmin)]">
              {(r.label || 'Round').toUpperCase()} {r.round}/{r.of}
            </span>
          ))}
        {rightSlot}
      </div>
    </header>
  );

  if (done) {
    return (
      <div className={`tv ${compact ? 'tv-compact' : ''}`} data-phase="done">
        {header}
        <div className="tv-fade flex flex-1 flex-col items-center justify-center gap-[2vmin] px-[4vmin] text-center">
          <div className="tv-phase">Workout complete</div>
          <div className="tv-exercise">{state.title}</div>
          <div className="tv-reps">Great work, {state.team}.</div>
        </div>
      </div>
    );
  }

  return (
    <div className={`tv ${compact ? 'tv-compact' : ''}`} data-phase={step.kind}>
      {header}

      <main className={`grid flex-1 items-center gap-[3vmin] px-[3vmin] py-[2vmin] ${hasExercise ? 'md:grid-cols-2' : ''}`}>
        <section className={`flex flex-col ${hasExercise ? 'items-start' : 'items-center text-center'}`}>
          <div className="tv-phase">{step.label || KIND_LABEL[step.kind]}</div>
          <div className={`tv-time ${urgent ? 'tv-urgent' : ''}`} aria-live="off">
            {timed ? formatCountdown(remaining) : formatElapsed(pos.elapsedMs)}
          </div>
          {timed ? (
            <div className="bar mt-[2vmin] w-full max-w-[90vmin]">
              <i style={{ width: `${pct}%` }} />
            </div>
          ) : (
            <div className="tv-meta mt-[1.5vmin]">Your pace. A coach taps Next to continue.</div>
          )}
          {paused ? (
            <div className="mt-[2vmin] inline-flex items-center gap-3 rounded-full bg-bg-3 px-[2.4vmin] py-[1vmin] text-[max(0.9rem,2.8vmin)] font-extrabold uppercase tracking-widest text-warning">
              <Pause size={20} /> Paused
            </div>
          ) : null}
        </section>

        {hasExercise ? (
          <section className="tv-fade min-w-0 border-l-[0.8vmin] pl-[3vmin]" style={{ borderColor: 'var(--phase)' }} key={`ex-${pos.index}`}>
            {step.exercise ? <div className="tv-exercise break-words">{step.exercise}</div> : null}
            {step.reps ? <div className="tv-reps mt-[1.2vmin] break-words">{step.reps}</div> : null}
            {step.notes ? <div className="tv-notes mt-[1.6vmin] break-words">{step.notes}</div> : null}
          </section>
        ) : null}
      </main>

      <footer className="flex flex-wrap items-end justify-between gap-3 px-[3vmin] pb-[2.5vmin]">
        <div className="tv-meta min-w-0">
          {next ? (
            <>
              <span className="font-bold uppercase tracking-widest text-ink-3">Up next </span>
              <span className="font-semibold text-ink">{next.exercise || next.label || KIND_LABEL[next.kind]}</span>
              {next.reps ? <span className="text-accent"> · {next.reps}</span> : null}
              {!next.manual ? <span> · {formatTotal(next.seconds)}</span> : null}
            </>
          ) : (
            <span className="font-bold uppercase tracking-widest text-ink-3">Last block</span>
          )}
        </div>
        <div className="tv-meta text-right">
          Block {pos.index + 1} of {state.steps.length}
          {workoutRemaining !== null ? <> · {formatCountdown(workoutRemaining * 1000)} left</> : null}
        </div>
      </footer>
    </div>
  );
}
