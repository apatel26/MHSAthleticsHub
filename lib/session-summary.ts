import { expandPlan, totalSeconds, type PlanNode, type Side } from '@/lib/timer/engine';

// Isomorphic (no server-only imports): used by the server, the email, and the schedule page in the browser.
export interface ExerciseLine {
  exercise: string;
  reps?: string;
  side: Side;
}

export interface SessionSummary {
  id: string;
  date: string;
  startTime: string | null;
  team: string;
  title: string;
  notes: string;
  totalSeconds: number;
  hasUntimed: boolean;
  exercises: ExerciseLine[];
}

export interface SessionLike {
  id: string;
  date: string;
  startTime: string | null;
  team: string;
  title: string;
  notes: string;
  plan: PlanNode[];
}

export function summarize(s: SessionLike): SessionSummary {
  const steps = expandPlan(s.plan);
  const seen = new Set<string>();
  const exercises: ExerciseLine[] = [];
  for (const st of steps) {
    for (const ex of st.exercises) {
      const key = `${ex.name}\u0000${ex.reps ?? ''}\u0000${ex.side}`;
      if (seen.has(key)) continue;
      seen.add(key);
      exercises.push({ exercise: ex.name, reps: ex.reps, side: ex.side });
    }
  }
  return {
    id: s.id,
    date: s.date,
    startTime: s.startTime,
    team: s.team,
    title: s.title,
    notes: s.notes,
    totalSeconds: totalSeconds(steps),
    hasUntimed: steps.some(x => x.manual),
    exercises,
  };
}
