import { describe, expect, it } from 'vitest';
import { CURRENT_SCALE, NEXT_SCALE, stagePoses } from '@/lib/tv-stage';

// Where the exercise blocks sit on the TV: pure numbers, so the animation's start and end positions are tested without a browser.
const sizes = { stage: 700, cur: 200, next: 180, eyebrow: 40 };

describe('stagePoses: one block on its own', () => {
  const p = stagePoses(sizes, false);

  it('centres the current block at full size', () => {
    expect(p.current).toEqual({ y: 250, scale: 1, opacity: 1 });
    expect(p.need).toBe(200);
  });

  it('keeps the next block invisible and below its final place, ready to rise', () => {
    const open = stagePoses(sizes, true);
    expect(p.next.opacity).toBe(0);
    expect(p.next.y).toBeGreaterThan(open.next.y);
    expect(p.next.scale).toBe(open.next.scale);
  });

  it('sends a finished block up and out', () => {
    expect(p.exit.opacity).toBe(0);
    expect(p.exit.y).toBeLessThan(p.current.y);
  });
});

describe('stagePoses: the next block is shown', () => {
  const closed = stagePoses(sizes, false);
  const open = stagePoses(sizes, true);

  it('moves the current block up and makes it a little smaller', () => {
    expect(open.current.y).toBeLessThan(closed.current.y);
    expect(open.current.scale).toBe(CURRENT_SCALE);
    expect(open.current.scale).toBeGreaterThan(0.6); // "a little smaller", not tiny
    expect(open.current.opacity).toBe(1);
  });

  it('puts the next block underneath, fully visible, a touch under full size', () => {
    const curBottom = open.current.y + sizes.cur * open.current.scale;
    const labelTop = open.next.y - sizes.eyebrow * open.next.scale;
    expect(open.next.opacity).toBe(1);
    expect(open.next.scale).toBe(NEXT_SCALE);
    expect(labelTop).toBeGreaterThan(curBottom); // a gap between the two, never touching
    expect(open.next.y + sizes.next * open.next.scale).toBeLessThanOrEqual(sizes.stage);
  });

  it('draws the line in the gap between them', () => {
    const curBottom = open.current.y + sizes.cur * open.current.scale;
    const labelTop = open.next.y - sizes.eyebrow * open.next.scale;
    expect(open.dividerY).toBeGreaterThan(curBottom);
    expect(open.dividerY).toBeLessThan(labelTop);
  });

  it('keeps the pair centred in the area', () => {
    const above = open.current.y;
    const below = sizes.stage - (open.next.y + sizes.next * open.next.scale);
    expect(Math.abs(above - below)).toBeLessThan(1);
  });

  it('asks for enough height where the area is not stretched (phones)', () => {
    expect(open.need).toBeGreaterThan(closed.need);
    expect(open.need).toBeCloseTo(sizes.cur * CURRENT_SCALE + (sizes.eyebrow + sizes.next) * NEXT_SCALE + 35, 0);
  });
});

describe('stagePoses: big blocks', () => {
  it('shrinks both blocks to fit when they would not fit as they are', () => {
    const big = { stage: 600, cur: 420, next: 380, eyebrow: 50 };
    const open = stagePoses(big, true);
    const bottom = open.next.y + big.next * open.next.scale;
    expect(open.current.scale).toBeLessThan(CURRENT_SCALE);
    expect(open.next.scale).toBeLessThan(NEXT_SCALE);
    expect(open.current.y).toBeGreaterThanOrEqual(0);
    expect(bottom).toBeLessThanOrEqual(big.stage);
    expect(open.next.scale / open.current.scale).toBeCloseTo(NEXT_SCALE / CURRENT_SCALE, 3); // they keep their proportions
  });

  it('never shrinks below 40% of the normal sizes, however tall they are', () => {
    const open = stagePoses({ stage: 200, cur: 900, next: 900, eyebrow: 60 }, true);
    expect(open.current.scale).toBeGreaterThanOrEqual(CURRENT_SCALE * 0.4 - 1e-9);
    expect(open.next.scale).toBeGreaterThanOrEqual(NEXT_SCALE * 0.4 - 1e-9);
    expect(open.current.y).toBe(0);
  });
});

describe('stagePoses: odd cases', () => {
  it('a current block with nothing to show: no gap, the next one takes the middle', () => {
    const open = stagePoses({ stage: 700, cur: 0, next: 180, eyebrow: 40 }, true);
    const label = open.next.y - 40 * open.next.scale;
    expect(open.current.y).toBeCloseTo(label, 5);
    expect(open.next.y + 180 * open.next.scale).toBeLessThan(700);
    expect(open.need).toBeCloseTo((40 + 180) * NEXT_SCALE, 5);
  });

  it('a next block with nothing to show still gets its label', () => {
    const open = stagePoses({ stage: 700, cur: 200, next: 0, eyebrow: 40 }, true);
    expect(open.next.opacity).toBe(1);
    expect(open.next.y).toBeGreaterThan(open.current.y + 200 * open.current.scale);
  });

  it('survives an area that has not been measured yet', () => {
    const p = stagePoses({ stage: 0, cur: 200, next: 180, eyebrow: 40 }, true);
    for (const n of [p.current.y, p.current.scale, p.next.y, p.next.scale, p.dividerY, p.need]) expect(Number.isFinite(n)).toBe(true);
    expect(p.current.y).toBe(0);
  });
});
