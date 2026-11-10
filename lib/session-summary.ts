import { expandPlan, totalSeconds, type PlanNode } from '@/lib/timer/engine';

// Isomorphic (no server-only imports): used by the server, the email, and the schedule page in the browser.
export interface ExerciseLine {
  exercise: string;
  reps?: string;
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
    if (!st.exercise) continue;
    const key = `${st.exercise}\u0000${st.reps ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    exercises.push({ exercise: st.exercise, reps: st.reps });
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
