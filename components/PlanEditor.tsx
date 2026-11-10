'use client';
import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Copy, Plus, Repeat, Trash2 } from 'lucide-react';
import { uid } from '@/components/api';
import { expandPlan, formatTotal, inferKind, totalSeconds, type BlockKind, type BlockNode, type ExerciseItem, type GroupNode, type PlanNode, type Side } from '@/lib/timer/engine';

const SIDES: { value: Side; label: string }[] = [
  { value: 'both', label: 'N/A (both sides)' },
  { value: 'left', label: 'Left side' },
  { value: 'right', label: 'Right side' },
];
const COLOR: Record<BlockKind, string> = {
  prep: 'var(--phase-prep)',
  work: 'var(--phase-work)',
  rest: 'var(--phase-rest)',
  other: 'var(--phase-other)',
};
const MAX_UI_DEPTH = 2; // groups inside groups, one level deep

// ── helpers (also used by the schedule editor) ─────────────────────────────

/** "90", "1:30", "1m30s", "2m", "45s" -> seconds. Returns null if it is not a duration. */
export function parseDuration(input: string): number | null {
  const t = input.trim().toLowerCase();
  if (!t) return null;
  let m = t.match(/^(\d+):([0-5]?\d)$/);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  m = t.match(/^(?:(\d+)\s*m(?:in)?)?\s*(?:(\d+)\s*s(?:ec)?)?$/);
  if (m && (m[1] || m[2])) return Number(m[1] || 0) * 60 + Number(m[2] || 0);
  if (/^\d+$/.test(t)) return Number(t);
  return null;
}

export function formatDuration(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function newBlock(kind: BlockKind = 'work'): BlockNode {
  return { type: 'block', id: uid(), label: kind === 'rest' ? 'Rest' : '', kind, seconds: kind === 'rest' ? 30 : 40, exercises: kind === 'rest' ? [] : [{ name: '', reps: '', side: 'both' }], notes: '' };
}

/** Plans saved before blocks could hold several exercises stored one `exercise`/`reps`; convert them for editing. */
export function normalizePlan(nodes: PlanNode[]): PlanNode[] {
  return nodes.map(n => {
    if (n.type === 'group') return { ...n, children: normalizePlan(n.children) };
    if (n.exercises) return n;
    const { exercise, reps, ...rest } = n;
    return { ...rest, exercises: exercise ? [{ name: exercise, reps, side: 'both' as const }] : [] };
  });
}

export function newGroup(): GroupNode {
  return { type: 'group', id: uid(), label: '', repeat: 3, children: [newBlock('work'), newBlock('rest')] };
}

/** Strip empty optional text and normalise untimed blocks before saving. */
export function cleanPlan(nodes: PlanNode[]): PlanNode[] {
  return nodes.map(n => {
    if (n.type === 'group') {
      const g: GroupNode = { type: 'group', id: n.id, repeat: n.repeat, children: cleanPlan(n.children) };
      if (n.label?.trim()) g.label = n.label.trim();
      return g;
    }
    const label = n.label.trim();
    // The coach names the block; its colour on the TV is worked out from that name ("Rest" -> rest colour, etc).
    const b: BlockNode = { type: 'block', id: n.id, label, kind: inferKind(label), seconds: n.manual ? 0 : n.seconds };
    if (n.manual) b.manual = true;
    const exercises: ExerciseItem[] = (n.exercises ?? [])
      .filter(e => e.name.trim())
      .map(e => ({ name: e.name.trim(), ...(e.reps?.trim() ? { reps: e.reps.trim() } : {}), side: e.side }));
    if (exercises.length) b.exercises = exercises;
    if (n.notes?.trim()) b.notes = n.notes.trim();
    return b;
  });
}

/** A readable reason the plan cannot be saved, or null. */
export function planProblem(nodes: PlanNode[]): string | null {
  const check = (list: PlanNode[]): string | null => {
    for (const n of list) {
      if (n.type === 'group') {
        if (!n.children.length) return 'A repeat group needs at least one block.';
        const inner = check(n.children);
        if (inner) return inner;
      } else if (!n.manual && n.seconds < 1) return 'Every timed block needs a length (for example 0:40).';
    }
    return null;
  };
  if (nodes.length === 0) return 'Add at least one block.';
  const p = check(nodes);
  if (p) return p;
  try {
    expandPlan(nodes);
  } catch (e) {
    return e instanceof Error ? e.message : 'This plan is too large.';
  }
  return null;
}

const insertAt = <T,>(list: T[], i: number, item: T): T[] => [...list.slice(0, i), item, ...list.slice(i)];
const removeAt = <T,>(list: T[], i: number): T[] => list.filter((_, idx) => idx !== i);
const replaceAt = <T,>(list: T[], i: number, item: T): T[] => list.map((x, idx) => (idx === i ? item : x));
function move<T>(list: T[], i: number, dir: -1 | 1): T[] {
  const j = i + dir;
  if (j < 0 || j >= list.length) return list;
  const copy = [...list];
  [copy[i], copy[j]] = [copy[j], copy[i]];
  return copy;
}
/** Duplicate with fresh ids so React keys and saved ids stay unique. */
function cloneNode(n: PlanNode): PlanNode {
  return n.type === 'group' ? { ...n, id: uid(), children: n.children.map(cloneNode) } : { ...n, id: uid() };
}

// ── UI ─────────────────────────────────────────────────────────────────────

/** Lets you clear the box and type a new number; it only snaps back to the last valid value when you leave it. */
function RepeatInput({ value, onCommit }: { value: number; onCommit: (n: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null); // null = show the real value
  return (
    <input
      className="input !w-16 text-center"
      type="number"
      min={1}
      max={99}
      value={draft ?? String(value)}
      aria-label="Times to repeat"
      onChange={e => {
        const raw = e.target.value;
        setDraft(raw);
        const n = Math.trunc(Number(raw));
        if (raw !== '' && Number.isFinite(n) && n >= 1 && n <= 99) onCommit(n);
      }}
      onBlur={() => setDraft(null)}
    />
  );
}

function DurationInput({ seconds, onCommit, label }: { seconds: number; onCommit: (s: number) => void; label: string }) {
  return (
    <input
      key={seconds}
      className="input text-center font-mono"
      defaultValue={formatDuration(seconds)}
      inputMode="numeric"
      aria-label={label}
      placeholder="0:40"
      onBlur={e => {
        const parsed = parseDuration(e.target.value);
        if (parsed === null || parsed > 21600) e.target.value = formatDuration(seconds);
        else onCommit(parsed);
      }}
      onKeyDown={e => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}

function ExerciseList({ items, onChange }: { items: ExerciseItem[]; onChange: (items: ExerciseItem[]) => void }) {
  const upd = (i: number, patch: Partial<ExerciseItem>) => onChange(items.map((x, idx) => (idx === i ? { ...x, ...patch } : x)));
  return (
    <div className="mt-3 space-y-2">
      {items.map((it, i) => (
        <div key={i} className="grid gap-2 sm:grid-cols-[1fr_9rem_11rem_auto] sm:items-center">
          <input className="input" value={it.name} placeholder="Exercise (e.g. Back Squat)" maxLength={120} aria-label="Exercise" onChange={e => upd(i, { name: e.target.value })} />
          <input className="input" value={it.reps ?? ''} placeholder="Reps (e.g. 5 × 5)" maxLength={60} aria-label="Reps" onChange={e => upd(i, { reps: e.target.value })} />
          <select className="input" value={it.side} aria-label="Side" onChange={e => upd(i, { side: e.target.value as Side })}>
            {SIDES.map(s => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
          <button type="button" className="btn btn-danger btn-sm !px-2" onClick={() => onChange(items.filter((_, idx) => idx !== i))} aria-label="Remove exercise">
            <Trash2 size={14} />
          </button>
        </div>
      ))}
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange([...items, { name: '', reps: '', side: 'both' }])}>
        <Plus size={14} /> Add exercise
      </button>
    </div>
  );
}

function RowTools({ i, count, onMove, onCopy, onDelete }: { i: number; count: number; onMove: (d: -1 | 1) => void; onCopy: () => void; onDelete: () => void }) {
  return (
    <div className="flex items-center gap-1">
      <button type="button" className="btn btn-ghost btn-sm !px-2" onClick={() => onMove(-1)} disabled={i === 0} aria-label="Move up">
        <ArrowUp size={14} />
      </button>
      <button type="button" className="btn btn-ghost btn-sm !px-2" onClick={() => onMove(1)} disabled={i === count - 1} aria-label="Move down">
        <ArrowDown size={14} />
      </button>
      <button type="button" className="btn btn-ghost btn-sm !px-2" onClick={onCopy} aria-label="Duplicate">
        <Copy size={14} />
      </button>
      <button type="button" className="btn btn-danger btn-sm !px-2" onClick={onDelete} aria-label="Delete">
        <Trash2 size={14} />
      </button>
    </div>
  );
}

function NodeList({ nodes, onChange, depth }: { nodes: PlanNode[]; onChange: (n: PlanNode[]) => void; depth: number }) {
  return (
    <div className="space-y-3">
      {nodes.map((node, i) => {
        const tools = (
          <RowTools
            i={i}
            count={nodes.length}
            onMove={d => onChange(move(nodes, i, d))}
            onCopy={() => onChange(insertAt(nodes, i + 1, cloneNode(node)))}
            onDelete={() => onChange(removeAt(nodes, i))}
          />
        );

        if (node.type === 'group') {
          return (
            <div key={node.id} className="rounded-xl border border-line-2 bg-bg-3 p-3">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Repeat size={16} className="text-accent" />
                  <span className="text-sm font-semibold">Repeat</span>
                  <RepeatInput value={node.repeat} onCommit={n => onChange(replaceAt(nodes, i, { ...node, repeat: n }))} />
                  <span className="text-sm font-semibold">times</span>
                  <input
                    className="input !w-40"
                    value={node.label ?? ''}
                    placeholder="Name (e.g. Set)"
                    maxLength={80}
                    aria-label="Group name"
                    onChange={e => onChange(replaceAt(nodes, i, { ...node, label: e.target.value }))}
                  />
                </div>
                {tools}
              </div>
              <div className="border-l-2 pl-3" style={{ borderColor: 'var(--accent)' }}>
                <NodeList nodes={node.children} depth={depth + 1} onChange={children => onChange(replaceAt(nodes, i, { ...node, children }))} />
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange(replaceAt(nodes, i, { ...node, children: [...node.children, newBlock('work')] }))}>
                    <Plus size={14} /> Block
                  </button>
                  {depth + 1 < MAX_UI_DEPTH ? (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange(replaceAt(nodes, i, { ...node, children: [...node.children, newGroup()] }))}>
                      <Repeat size={14} /> Group
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          );
        }

        const set = (patch: Partial<BlockNode>) => onChange(replaceAt(nodes, i, { ...node, ...patch }));
        return (
          <div key={node.id} className="rounded-xl border border-line bg-bg p-3" style={{ borderLeft: `4px solid ${COLOR[inferKind(node.label)]}` }}>
            <div className="grid gap-2 sm:grid-cols-[1fr_6rem_auto] sm:items-center">
              <input className="input" value={node.label} placeholder="Name this block (e.g. Get ready, Station 1, Rest)" maxLength={80} aria-label="Label" onChange={e => set({ label: e.target.value })} />
              {node.manual ? (
                <div className="text-center text-xs text-ink-3">untimed</div>
              ) : (
                <DurationInput seconds={node.seconds} label="Length (minutes:seconds)" onCommit={s => set({ seconds: s })} />
              )}
              {tools}
            </div>
            <ExerciseList items={node.exercises ?? []} onChange={exercises => set({ exercises })} />
            <input className="input mt-2" value={node.notes ?? ''} placeholder="Notes for athletes (optional)" maxLength={300} aria-label="Notes" onChange={e => set({ notes: e.target.value })} />
            <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs text-ink-2">
              <input type="checkbox" checked={!!node.manual} onChange={e => set({ manual: e.target.checked, seconds: e.target.checked ? 0 : node.seconds || 40 })} />
              Untimed: counts up until a coach taps Next
            </label>
          </div>
        );
      })}
    </div>
  );
}

export function PlanEditor({ value, onChange }: { value: PlanNode[]; onChange: (plan: PlanNode[]) => void }) {
  const summary = useMemo(() => {
    try {
      const steps = expandPlan(value);
      return { steps, total: totalSeconds(steps) };
    } catch {
      return null;
    }
  }, [value]);

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold uppercase tracking-widest text-ink-3">Workout blocks</h3>
        {summary ? (
          <span className="text-xs text-ink-2">
            {summary.steps.length} block{summary.steps.length === 1 ? '' : 's'}
            {summary.total ? ` · ${formatTotal(summary.total)}` : ''}
          </span>
        ) : (
          <span className="text-xs text-danger">Too large or nested too deeply</span>
        )}
      </div>

      {summary && summary.steps.length > 0 && summary.total > 0 ? (
        <div className="mb-4 flex h-3 overflow-hidden rounded-full bg-bg-3" aria-hidden>
          {summary.steps.slice(0, 300).map((s, idx) => (
            <i key={idx} style={{ width: `${Math.max(0.4, ((s.manual ? 20 : s.seconds) / (summary.total + 20 * summary.steps.filter(x => x.manual).length)) * 100)}%`, background: COLOR[s.kind], opacity: 0.9 }} className="block h-full" />
          ))}
        </div>
      ) : null}

      <NodeList nodes={value} onChange={onChange} depth={0} />

      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className="btn btn-ghost" onClick={() => onChange([...value, newBlock('work')])}>
          <Plus size={16} /> Add block
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => onChange([...value, newGroup()])}>
          <Repeat size={16} /> Add repeat group
        </button>
      </div>
    </div>
  );
}
