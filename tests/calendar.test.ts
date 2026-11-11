import { describe, expect, it } from 'vitest';
import { addMonthsYmd, monthGrid, monthLabel, startOfMonthYmd, weekLabel } from '@/lib/calendar';
import { startOfWeekYmd } from '@/lib/time';

describe('addMonthsYmd', () => {
  it('moves by whole months and keeps the day', () => {
    expect(addMonthsYmd('2026-11-18', 1)).toBe('2026-12-18');
    expect(addMonthsYmd('2026-11-18', -1)).toBe('2026-10-18');
  });
  it('crosses year ends in both directions', () => {
    expect(addMonthsYmd('2026-12-05', 1)).toBe('2027-01-05');
    expect(addMonthsYmd('2026-01-05', -1)).toBe('2025-12-05');
    expect(addMonthsYmd('2026-01-05', 14)).toBe('2027-03-05');
  });
  it('clamps to the last day of a shorter month', () => {
    expect(addMonthsYmd('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonthsYmd('2028-01-31', 1)).toBe('2028-02-29'); // leap year
    expect(addMonthsYmd('2026-03-31', -1)).toBe('2026-02-28');
    expect(addMonthsYmd('2026-05-31', 1)).toBe('2026-06-30');
  });
});

describe('monthGrid', () => {
  it('covers the month in whole Monday-to-Sunday weeks', () => {
    const g = monthGrid('2026-11-18');
    expect(g.month).toBe('2026-11');
    expect(g.weeks.every(w => w.length === 7)).toBe(true);
    for (const w of g.weeks) expect(startOfWeekYmd(w[0])).toBe(w[0]); // every row starts on a Monday
    const days = g.weeks.flat();
    expect(days[0] <= '2026-11-01').toBe(true);
    expect(days[days.length - 1] >= '2026-11-30').toBe(true);
    // 1 November 2026 is a Sunday, so the first row starts on Monday 26 October.
    expect(g.weeks[0][0]).toBe('2026-10-26');
    expect(g.weeks[0][6]).toBe('2026-11-01');
    expect(g.weeks).toHaveLength(6);
  });
  it('has no gaps or repeats between days', () => {
    const days = monthGrid('2027-02-10').weeks.flat();
    expect(new Set(days).size).toBe(days.length);
    expect([...days].sort()).toEqual(days);
  });
  it('uses four weeks when a month fits exactly', () => {
    // February 2027 starts on a Monday and has 28 days.
    const g = monthGrid('2027-02-14');
    expect(g.weeks).toHaveLength(4);
    expect(g.weeks[0][0]).toBe('2027-02-01');
    expect(g.weeks[3][6]).toBe('2027-02-28');
  });
  it('gives the same grid for any day of the month', () => {
    expect(monthGrid('2026-11-01')).toEqual(monthGrid('2026-11-30'));
  });
  it('always stays inside the 62-day range the sessions API allows', () => {
    for (let m = 0; m < 24; m++) {
      const g = monthGrid(addMonthsYmd('2026-01-15', m));
      const days = g.weeks.flat();
      const span = (Date.parse(days[days.length - 1]) - Date.parse(days[0])) / 86_400_000;
      expect(span).toBeLessThanOrEqual(62);
      expect(g.weeks.length).toBeGreaterThanOrEqual(4);
      expect(g.weeks.length).toBeLessThanOrEqual(6);
    }
  });
});

describe('labels', () => {
  it('names the month', () => {
    expect(monthLabel('2026-11-18')).toBe('November 2026');
    expect(startOfMonthYmd('2026-11-18')).toBe('2026-11-01');
  });
  it('writes the week range compactly', () => {
    expect(weekLabel('2026-11-09')).toBe('Nov 9 – 15, 2026');
    expect(weekLabel('2026-10-26')).toBe('Oct 26 – Nov 1, 2026');
    expect(weekLabel('2026-12-28')).toBe('Dec 28, 2026 – Jan 3, 2027');
  });
});
