import { z } from 'zod';

// Isomorphic: validated on the server, used by the settings dialog and the TV screen in the browser.
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #C5B358');
const flag = z.boolean();

export const tvSettingsSchema = z
  .object({
    /** Which side of the weight room this TV faces. 'both' shows the two sides next to each other. */
    side: z.enum(['both', 'left', 'right']),
    sideNames: z.object({ left: z.string().trim().min(1).max(24), right: z.string().trim().min(1).max(24) }).strict(),
    /** split = timer + exercises, timer = timer only, exercise = exercises first, timer smaller. */
    layout: z.enum(['split', 'timer', 'exercise']),
    textScale: z.enum(['small', 'normal', 'large', 'xlarge']),
    background: z.enum(['phase', 'black']),
    accent: hex.nullable(),
    colors: z.object({ work: hex.nullable(), rest: hex.nullable(), prep: hex.nullable() }).strict(),
    show: z
      .object({ team: flag, title: flag, rounds: flag, next: flag, blockCount: flag, progress: flag, notes: flag, clock: flag })
      .strict(),
    urgent: z.object({ seconds: z.union([z.literal(0), z.literal(3), z.literal(5), z.literal(10)]), pulse: flag }).strict(),
    /** Shortly before a block ends, its exercises slide up and shrink and the next block's exercises appear underneath. */
    nextPreview: z.object({ enabled: flag, seconds: z.number().int().min(5).max(60) }).strict(),
    /** How long "Workout complete" stays up before the TV goes back to its idle screen. */
    complete: z.object({ seconds: z.number().int().min(5).max(120) }).strict(),
    sound: z
      .object({ enabled: flag, tenSecond: flag, countdown: flag, endTone: flag, volume: z.number().int().min(0).max(100) })
      .strict(),
    idle: z
      .object({
        showClock: flag,
        clock24h: flag,
        showDate: flag,
        showLogo: flag,
        showSessions: flag,
        /** A small "next workout starts in 42:10" line. */
        showCountdown: flag,
        showQuotes: flag,
        /** Quotes hidden on THIS TV. Every other active quote shows, including ones added later. */
        hiddenQuoteIds: z.array(z.string().uuid()).max(500),
        quoteSeconds: z.number().int().min(4).max(120),
      })
      .strict(),
    controls: z.object({ allowOnTv: flag, hideAfterSeconds: z.number().int().min(2).max(60), showFullscreenButton: flag }).strict(),
    keepAwake: flag,
  })
  .strict();

export type TvSettings = z.infer<typeof tvSettingsSchema>;

export const DEFAULT_TV_SETTINGS: TvSettings = {
  side: 'both',
  sideNames: { left: 'Left side', right: 'Right side' },
  layout: 'split',
  textScale: 'normal',
  background: 'phase',
  accent: null,
  colors: { work: null, rest: null, prep: null },
  show: { team: true, title: true, rounds: true, next: true, blockCount: true, progress: true, notes: true, clock: false },
  urgent: { seconds: 5, pulse: true },
  nextPreview: { enabled: true, seconds: 15 },
  complete: { seconds: 15 },
  sound: { enabled: true, tenSecond: true, countdown: true, endTone: true, volume: 100 },
  idle: { showClock: true, clock24h: false, showDate: true, showLogo: true, showSessions: true, showCountdown: true, showQuotes: true, hiddenQuoteIds: [], quoteSeconds: 12 },
  controls: { allowOnTv: true, hideAfterSeconds: 6, showFullscreenButton: true },
  keepAwake: true,
};

export const TEXT_SCALE: Record<TvSettings['textScale'], number> = { small: 0.85, normal: 1, large: 1.2, xlarge: 1.4 };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function deepMerge(base: unknown, over: unknown): unknown {
  if (!isObj(base) || !isObj(over)) return over === undefined ? base : over;
  const out: Record<string, unknown> = { ...base };
  for (const k of Object.keys(base)) out[k] = deepMerge(base[k], over[k]);
  return out;
}

/**
 * Fill in anything missing (new options added later) and fall back to defaults if the stored value is invalid.
 * Old settings kept a list of the ONLY quotes a TV may show (`idle.quoteIds`), so quotes added later never appeared.
 * That list is ignored now (deepMerge only keeps keys that still exist), so every quote shows unless it is hidden.
 */
export function mergeSettings(stored: unknown): TvSettings {
  const parsed = tvSettingsSchema.safeParse(deepMerge(DEFAULT_TV_SETTINGS, stored));
  return parsed.success ? parsed.data : DEFAULT_TV_SETTINGS;
}
