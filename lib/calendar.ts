// Isomorphic date helpers for the Schedule page's month view (weeks run Monday to Sunday, like the week view).
import { addDaysYmd, startOfWeekYmd } from '@/lib/time';

const pad = (n: number, width = 2) => String(n).padStart(width, '0');
const daysInMonth = (year: number, month1: number) => new Date(Date.UTC(year, month1, 0)).getUTCDate();

/** The first day of the month containing `ymd`. */
export function startOfMonthYmd(ymd: string): string {
  return `${ymd.slice(0, 7)}-01`;
}

/** Moves by whole months and keeps the day of the month where it exists (31 Jan + 1 month = 28 or 29 Feb). */
export function addMonthsYmd(ymd: string, months: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  return `${pad(year, 4)}-${pad(month)}-${pad(Math.min(d, daysInMonth(year, month)))}`;
}

export interface MonthGrid {
  /** "2026-11" */
  month: string;
  /** Whole weeks, Monday first. The first and last week include days of the neighbouring months. */
  weeks: string[][];
}

/** The weeks that cover the month containing `ymd` (four to six of them). */
export function monthGrid(ymd: string): MonthGrid {
  const first = startOfMonthYmd(ymd);
  const [y, m] = first.split('-').map(Number);
  const last = `${first.slice(0, 7)}-${pad(daysInMonth(y, m))}`;
  const end = addDaysYmd(startOfWeekYmd(last), 6);
  const weeks: string[][] = [];
  for (let start = startOfWeekYmd(first); start <= end; start = addDaysYmd(start, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, i) => addDaysYmd(start, i)));
  }
  return { month: first.slice(0, 7), weeks };
}

/** "November 2026" */
export function monthLabel(ymd: string): string {
  const [y, m] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** "Nov 9 – 15, 2026", "Oct 26 – Nov 1, 2026" or "Dec 28, 2026 – Jan 3, 2027" for the week starting on `start`. */
export function weekLabel(start: string): string {
  const [sy, sm, sd] = start.split('-').map(Number);
  const [ey, em, ed] = addDaysYmd(start, 6).split('-').map(Number);
  const mon = (y: number, m: number) => new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
  if (sy !== ey) return `${mon(sy, sm)} ${sd}, ${sy} – ${mon(ey, em)} ${ed}, ${ey}`;
  if (sm !== em) return `${mon(sy, sm)} ${sd} – ${mon(ey, em)} ${ed}, ${sy}`;
  return `${mon(sy, sm)} ${sd} – ${ed}, ${sy}`;
}
