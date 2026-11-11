'use client';
import type { CSSProperties, ReactNode } from 'react';
import { Pause } from 'lucide-react';
import { formatCountdown, formatElapsed, formatTotal, resolve, type ExerciseItem, type Step, type TimerState } from '@/lib/timer/engine';
import { APP_TZ } from '@/lib/time';
import { DEFAULT_TV_SETTINGS, TEXT_SCALE, type TvSettings } from '@/lib/tv-settings';

const KIND_LABEL: Record<Step['kind'], string> = { prep: 'Get ready', work: 'Work', rest: 'Rest', other: 'Up next' };

interface Col {
  title?: string;
  items: ExerciseItem[];
}

function Column({ title, items }: Col) {
  return (
    <div className="min-w-0">
      {title ? <div className="tv-meta mb-[1.2vmin] font-extrabold uppercase tracking-widest !text-accent">{title}</div> : null}
      <ul className="space-y-[1.8vmin]">
        {items.map((it, i) => (
          <li key={i}>
            <div className="tv-exercise break-words">{it.name}</div>
            {it.reps ? <div className="tv-reps mt-[0.6vmin] break-words">{it.reps}</div> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Which exercises this TV shows for a block, and in how many columns. Follows the TV's "side" setting. */
export function columnsFor(step: Step | undefined, settings: TvSettings): Col[] {
  const items = step?.exercises ?? [];
  const leftItems = items.filter(e => e.side === 'left' || e.side === 'both');
  const rightItems = items.filter(e => e.side === 'right' || e.side === 'both');
  const allShared = items.every(e => e.side === 'both');
  let columns: Col[];
  if (settings.side === 'left') columns = [{ items: leftItems }];
  else if (settings.side === 'right') columns = [{ items: rightItems }];
  else if (allShared) columns = [{ items }];
  else columns = [{ title: settings.sideNames.left, items: leftItems }, { title: settings.sideNames.right, items: rightItems }];
  return columns.filter(c => c.items.length > 0);
}

/** A block that lists many exercises gets smaller type so they all fit. */
function factorFor(columns: Col[]): number {
  const biggest = Math.max(0, ...columns.map(c => c.items.length));
  return biggest <= 1 ? 1 : biggest === 2 ? 0.8 : biggest === 3 ? 0.65 : 0.5;
}

/**
 * The big timer: countdown, this block's exercises (per side), what is next, and progress. Follows the TV's settings.
 * `returnInMs` is set on the TV while "Workout complete" is showing, to say how long until it returns to the idle screen.
 */
export function TimerView({
  state,
  now,
  compact = false,
  rightSlot,
  settings = DEFAULT_TV_SETTINGS,
  returnInMs = null,
}: {
  state: TimerState;
  now: number;
  compact?: boolean;
  rightSlot?: ReactNode;
  settings?: TvSettings;
  returnInMs?: number | null;
}) {
  const pos = resolve(state, now);
  if (!pos) return null;

  const done = pos.done;
  const step = state.steps[pos.index];
  const paused = state.status === 'paused';
  const timed = pos.remainingMs !== null;
  const remaining = pos.remainingMs ?? 0;
  const total = timed ? pos.elapsedMs + remaining : 0;
  const pct = timed && total > 0 ? Math.min(100, (pos.elapsedMs / total) * 100) : 0;
  const urgent = timed && !paused && !done && settings.urgent.seconds > 0 && remaining <= settings.urgent.seconds * 1000;
  const next = done ? undefined : state.steps[pos.index + 1];
  const sh = settings.show;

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

  // This block's exercises, and (shortly before it ends) the next block's.
  const columns = columnsFor(step, settings);
  const exFactor = factorFor(columns);
  const currentHas = columns.length > 0 || (sh.notes && !!step?.notes);
  const previewOn = settings.nextPreview.enabled && settings.layout !== 'timer';
  const nextColumns = previewOn && next ? columnsFor(next, settings) : [];
  const nextFactor = factorFor(nextColumns);
  const previewOpen = previewOn && !!next && timed && remaining <= settings.nextPreview.seconds * 1000;

  const showExercises = settings.layout !== 'timer' && (currentHas || nextColumns.length > 0);
  const style = {
    '--tv-scale': TEXT_SCALE[settings.textScale],
    '--time-factor': settings.layout === 'exercise' ? 0.55 : 1,
    '--ex-factor': exFactor,
    ...(settings.colors.work ? { '--phase-work': settings.colors.work } : {}),
    ...(settings.colors.rest ? { '--phase-rest': settings.colors.rest } : {}),
    ...(settings.colors.prep ? { '--phase-prep': settings.colors.prep } : {}),
    ...(settings.accent ? { '--accent': settings.accent } : {}),
  } as CSSProperties;
  const clock = new Date(now).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: APP_TZ });

  const header = (
    <header className="flex flex-wrap items-center justify-between gap-3 px-[3vmin] pt-[2.5vmin]">
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        {sh.team ? <span className="chip chip-accent !text-[max(0.75rem,1.9vmin)]">{state.team}</span> : null}
        {sh.title ? <span className="tv-meta truncate font-semibold !text-ink">{state.title}</span> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {sh.rounds &&
          !done &&
          step.rounds.map((r, i) => (
            <span key={i} className="chip !text-[max(0.75rem,1.9vmin)]">
              {(r.label || 'Round').toUpperCase()} {r.round}/{r.of}
            </span>
          ))}
        {sh.clock ? <span className="tv-meta font-bold !text-ink">{clock}</span> : null}
        {rightSlot}
      </div>
    </header>
  );

  const cls = `tv ${compact ? 'tv-compact' : ''}`;
  const bg = settings.background;

  if (done) {
    return (
      <div className={cls} data-phase="done" data-bg={bg} style={style} data-testid="tv-complete">
        {header}
        <div className="tv-fade flex flex-1 flex-col items-center justify-center gap-[2vmin] px-[4vmin] text-center">
          <div className="tv-phase">Workout complete</div>
          <div className="tv-exercise">{state.title}</div>
          <div className="tv-reps">Great work, {state.team}.</div>
          {returnInMs !== null ? <div className="tv-meta mt-[1vmin]">Back to the home screen in {Math.max(0, Math.ceil(returnInMs / 1000))}s</div> : null}
        </div>
      </div>
    );
  }

  const preview =
    previewOn && next ? (
      <div className="tv-preview" data-testid="tv-preview" data-open={previewOpen} aria-hidden={!previewOpen}>
        <div>
          {currentHas ? <div className="tv-divider mt-[2.6vmin]" /> : null}
          <div className="tv-preview-body pt-[2.2vmin]" style={{ '--ex-factor': nextFactor, '--ex-shrink': 0.62 } as CSSProperties}>
            <div className="tv-meta mb-[1.2vmin] font-extrabold uppercase tracking-widest !text-ink">
              <span className="!text-accent">Next</span> · {next.label || KIND_LABEL[next.kind]}
              {!next.manual ? ` · ${formatTotal(next.seconds)}` : ''}
            </div>
            {nextColumns.length > 0 ? (
              <div className={`grid gap-[3vmin] ${nextColumns.length > 1 ? 'grid-cols-2' : ''}`}>
                {nextColumns.map((c, i) => (
                  <Column key={i} title={c.title} items={c.items} />
                ))}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    ) : null;

  return (
    <div className={cls} data-phase={step.kind} data-bg={bg} style={style}>
      {header}

      <main className={`grid flex-1 items-center gap-[3vmin] px-[3vmin] py-[2vmin] ${showExercises ? (settings.layout === 'exercise' ? '' : 'md:grid-cols-[0.85fr_1.15fr]') : ''}`}>
        <section className={`flex flex-col ${showExercises ? 'items-start' : 'items-center text-center'}`}>
          <div className="tv-phase">{step.label || KIND_LABEL[step.kind]}</div>
          <div className={`tv-time ${urgent ? `tv-urgent ${settings.urgent.pulse ? 'tv-pulse' : ''}` : ''}`} aria-live="off">
            {timed ? formatCountdown(remaining) : formatElapsed(pos.elapsedMs)}
          </div>
          {sh.progress && timed ? (
            <div className="bar mt-[2vmin] w-full max-w-[90vmin]">
              <i style={{ width: `${pct}%` }} />
            </div>
          ) : null}
          {!timed ? <div className="tv-meta mt-[1.5vmin]">Your pace. A coach taps Next to continue.</div> : null}
          {paused ? (
            <div className="mt-[2vmin] inline-flex items-center gap-3 rounded-full bg-bg-3 px-[2.4vmin] py-[1vmin] text-[max(0.9rem,2.8vmin)] font-extrabold uppercase tracking-widest text-warning">
              <Pause size={20} /> Paused
            </div>
          ) : null}
        </section>

        {showExercises ? (
          <section className="tv-promote min-w-0 border-l-[0.8vmin] pl-[3vmin]" style={{ borderColor: 'var(--phase)' }} key={`ex-${pos.index}`}>
            {currentHas ? (
              <div className="tv-ex-main" style={{ '--ex-shrink': previewOpen ? 0.72 : 1 } as CSSProperties}>
                <div className={`grid gap-[3vmin] ${columns.length > 1 ? 'grid-cols-2' : ''}`}>
                  {columns.map((c, i) => (
                    <Column key={i} title={c.title} items={c.items} />
                  ))}
                </div>
                {sh.notes && step.notes ? <div className="tv-notes mt-[2vmin] break-words">{step.notes}</div> : null}
              </div>
            ) : null}
            {preview}
          </section>
        ) : null}
      </main>

      <footer className="flex flex-wrap items-end justify-between gap-3 px-[3vmin] pb-[2.5vmin]">
        <div className="tv-meta min-w-0">
          {sh.next ? (
            next ? (
              <>
                <span className="font-bold uppercase tracking-widest text-ink-3">Up next </span>
                <span className="font-semibold text-ink">{next.label || next.exercises.map(e => e.name).join(', ') || KIND_LABEL[next.kind]}</span>
                {next.label && next.exercises.length ? <span className="text-accent"> · {next.exercises.map(e => e.name).join(', ')}</span> : null}
                {!next.manual ? <span> · {formatTotal(next.seconds)}</span> : null}
              </>
            ) : (
              <span className="font-bold uppercase tracking-widest text-ink-3">Last block</span>
            )
          ) : null}
        </div>
        {sh.blockCount ? (
          <div className="tv-meta text-right">
            Block {pos.index + 1} of {state.steps.length}
            {workoutRemaining !== null ? <> · {formatCountdown(workoutRemaining * 1000)} left</> : null}
          </div>
        ) : null}
      </footer>
    </div>
  );
}
