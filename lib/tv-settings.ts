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
        showQuotes: flag,
        /** null = every active quote/message; otherwise only these. */
        quoteIds: z.array(z.string().uuid()).max(200).nullable(),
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
  sound: { enabled: true, tenSecond: true, countdown: true, endTone: true, volume: 100 },
  idle: { showClock: true, clock24h: false, showDate: true, showLogo: true, showSessions: true, showQuotes: true, quoteIds: null, quoteSeconds: 12 },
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

/** Fill in anything missing (new options added later) and fall back to defaults if the stored value is invalid. */
export function mergeSettings(stored: unknown): TvSettings {
  const parsed = tvSettingsSchema.safeParse(deepMerge(DEFAULT_TV_SETTINGS, stored));
  return parsed.success ? parsed.data : DEFAULT_TV_SETTINGS;
}
