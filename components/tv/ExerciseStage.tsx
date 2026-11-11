'use client';
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { stagePoses, type Pose } from '@/lib/tv-stage';

export interface StageBlock {
  /** Position of this block in the workout. */
  index: number;
  /** Phase colour (a CSS value) for the bar beside its exercises. */
  color: string;
  /** Type-size factor: a block with many exercises uses smaller type so they all fit. */
  factor: number;
  /** "Next · Row · 0:30", shown above the block while it is the upcoming one. */
  eyebrow: ReactNode;
  /** True when there is nothing to show for this block (no exercises, no notes). */
  empty: boolean;
  children: ReactNode;
}

type Size = { h: number; e: number };
type Role = 'prev' | 'cur' | 'next';

/**
 * The exercises on the TV, as three layers that stay on screen from one block to the next: the block that just ended, the one
 * that is on, and the one coming. A layer never gets rebuilt when the workout moves on; it just slides to its new place.
 *
 *  - Normally the current block sits alone in the middle.
 *  - Shortly before it ends (`open`) it glides up and gets a little smaller, a thin line draws in under it, and the next
 *    block's label, exercises and reps rise into view underneath.
 *  - When the block changes, the next block glides into the middle and grows to full size while the old one fades away.
 *
 * Everything moves with transforms only (no text re-flow), so it stays smooth on a slow TV. The heights it needs are
 * measured, and a layer only starts animating after it has been placed once, so nothing ever flies in from the wrong spot.
 */
export function ExerciseStage({ current, open, blocks }: { current: number; open: boolean; blocks: StageBlock[] }) {
  const areaRef = useRef<HTMLDivElement>(null);
  const [areaH, setAreaH] = useState<number | null>(null);
  const [sizes, setSizes] = useState<Record<number, Size>>({});

  useEffect(() => {
    const el = areaRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(() => setAreaH(el.clientHeight));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const report = useCallback((index: number, h: number, e: number) => {
    setSizes(prev => (prev[index]?.h === h && prev[index]?.e === e ? prev : { ...prev, [index]: { h, e } }));
  }, []);

  const cur = sizes[current];
  const nxt = sizes[current + 1];
  const showNext = open && !!nxt;
  const laid = cur ? stagePoses({ stage: areaH ?? 0, cur: cur.h, next: nxt?.h ?? 0, eyebrow: nxt?.e ?? 0 }, showNext) : null;
  const poses = areaH !== null ? laid : null;
  // Where the area is not stretched to fill the screen (a phone, or the "exercises first" layout) it must be tall enough itself.
  const need = laid?.need ?? 0;
  const poseOf = (role: Role): Pose | null => (poses === null ? null : role === 'prev' ? poses.exit : role === 'cur' ? poses.current : poses.next);
  const dividerOn = showNext && (cur?.h ?? 0) > 0;

  // The divider follows the same rule as the layers: no animation until it has been placed once.
  const [lineArmed, setLineArmed] = useState(false);
  const placed = poses !== null;
  useEffect(() => {
    if (!placed) return;
    const id = requestAnimationFrame(() => setLineArmed(true));
    return () => cancelAnimationFrame(id);
  }, [placed]);

  return (
    <div
      ref={areaRef}
      className="tv-stage min-w-0 self-stretch"
      data-testid="tv-stage"
      data-open={showNext}
      style={need > 0 ? { minHeight: `min(${Math.ceil(need)}px, 62dvh)` } : undefined}
    >
      {poses ? (
        <div className="tv-divider" data-on={dividerOn} data-armed={lineArmed} aria-hidden style={{ transform: `translate3d(0, ${Math.round(poses.dividerY)}px, 0)` }}>
          <i />
        </div>
      ) : null}
      {blocks.map(b => {
        const role: Role = b.index < current ? 'prev' : b.index === current ? 'cur' : 'next';
        return <Layer key={b.index} block={b} role={role} pose={poseOf(role)} shown={role === 'next' && showNext} report={report} />;
      })}
    </div>
  );
}

function Layer({ block, role, pose, shown, report }: { block: StageBlock; role: Role; pose: Pose | null; shown: boolean; report: (index: number, h: number, e: number) => void }) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const eyebrowRef = useRef<HTMLDivElement>(null);
  const [armed, setArmed] = useState(false);
  const [measured, setMeasured] = useState(false);

  useEffect(() => {
    const body = bodyRef.current;
    const eyebrow = eyebrowRef.current;
    if (!body || !eyebrow || typeof ResizeObserver === 'undefined') return;
    const read = () => {
      report(block.index, body.offsetHeight, eyebrow.offsetHeight);
      setMeasured(true);
    };
    const watch = new ResizeObserver(read);
    watch.observe(body);
    watch.observe(eyebrow);
    return () => watch.disconnect();
  }, [block.index, report]);

  const ready = pose !== null && measured;
  // Armed one frame after its first correct placement: from then on, changes glide instead of jumping.
  useEffect(() => {
    if (!ready) return;
    const id = requestAnimationFrame(() => setArmed(true));
    return () => cancelAnimationFrame(id);
  }, [ready]);

  const style = {
    transform: `translate3d(0, ${ready ? Math.round(pose.y) : 0}px, 0) scale(${ready ? Math.round(pose.scale * 1000) / 1000 : 1})`,
    opacity: ready ? pose.opacity : 0,
    // Fully faded out means really gone (not on screen, not in the page text); the switch waits for the fade (see globals.css).
    visibility: ready && pose.opacity > 0 ? 'visible' : 'hidden',
    transitionProperty: armed ? undefined : 'none',
    '--ex-factor': block.factor,
  } as CSSProperties;

  return (
    <div className="tv-layer" data-role={role} data-shown={shown} data-index={block.index} data-armed={armed} aria-hidden={role !== 'cur'} style={style}>
      <div ref={eyebrowRef} className="tv-eyebrow tv-meta font-extrabold uppercase tracking-widest !text-ink">
        {block.eyebrow}
      </div>
      <div ref={bodyRef} className="tv-layer-body" data-empty={block.empty} style={{ '--bar': block.color } as CSSProperties}>
        {block.empty ? null : block.children}
      </div>
    </div>
  );
}
