// Isomorphic and pure: where the exercise blocks sit on the TV, in pixels. Used by the TV screen (components/tv/ExerciseStage.tsx)
// and tested without a browser. All the movement is done with transforms, so it is smooth even on a slow TV.

/** How big the current block gets when the next one is shown (1 = full size). "A little smaller". */
export const CURRENT_SCALE = 0.74;
/** How big the next block is shown. It is the star of the preview, so only a touch under full size. */
export const NEXT_SCALE = 0.92;
/** The two blocks together never use more than this share of the height; if they would, both shrink to fit. */
const FILL = 0.94;

export interface StageSizes {
  /** Height of the area the exercises live in. */
  stage: number;
  /** Natural height of the current block (0 if it has no exercises). */
  cur: number;
  /** Natural height of the next block's exercises (0 if none). */
  next: number;
  /** Height of the small "NEXT · Row · 0:30" label that sits above the next block. */
  eyebrow: number;
}

export interface Pose {
  /** Distance of the block's top edge from the top of the area. */
  y: number;
  scale: number;
  opacity: number;
}

export interface StagePoses {
  /** The block that is on now. Centred while alone; on top and smaller while the next one is shown. */
  current: Pose;
  /** The upcoming block. Waiting just below (invisible) until the preview opens, then rising into place. */
  next: Pose;
  /** Where a block that just finished drifts off to. */
  exit: Pose;
  /** Top edge of the thin line between the two blocks. */
  dividerY: number;
  /** Height the area needs so nothing is cut off where it is not stretched to fill the screen (phones). */
  need: number;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export function stagePoses(sizes: StageSizes, open: boolean): StagePoses {
  const stage = Math.max(0, sizes.stage);
  const cur = Math.max(0, sizes.cur);
  const next = Math.max(0, sizes.next);
  const eyebrow = Math.max(0, sizes.eyebrow);
  const gap = cur > 0 ? clamp(Math.round(stage * 0.05), 10, 44) : 0;
  const drift = clamp(Math.round(stage * 0.09), 14, 90);

  // The open layout: current (smaller) on top, a gap with the divider, then the "Next" label and the next block.
  const wanted = cur * CURRENT_SCALE + gap + (eyebrow + next) * NEXT_SCALE;
  const room = stage * FILL;
  const shrinkable = wanted - gap;
  const fit = wanted > room && shrinkable > 0 ? clamp((room - gap) / shrinkable, 0.4, 1) : 1;
  const curScale = CURRENT_SCALE * fit;
  const nextScale = NEXT_SCALE * fit;
  const total = cur * curScale + gap + (eyebrow + next) * nextScale;
  const top = Math.max(0, (stage - total) / 2);
  const nextY = top + cur * curScale + gap + eyebrow * nextScale;

  const closedCurrent: Pose = { y: Math.max(0, (stage - cur) / 2), scale: 1, opacity: 1 };
  return {
    current: open ? { y: top, scale: curScale, opacity: 1 } : closedCurrent,
    next: open ? { y: nextY, scale: nextScale, opacity: 1 } : { y: nextY + drift, scale: nextScale, opacity: 0 },
    exit: { y: closedCurrent.y - drift, scale: CURRENT_SCALE, opacity: 0 },
    dividerY: top + cur * curScale + gap / 2,
    need: open ? wanted : cur,
  };
}
