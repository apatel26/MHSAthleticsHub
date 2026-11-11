import { z } from 'zod';
import { EVENT_KEYS, type EventKey } from '@/lib/notify-prefs';

// Server-side validation only. It lives apart from lib/notify-prefs.ts on purpose: that file is also used in the browser
// (the Settings screen), and importing zod there would ship the whole library to every phone and make it probe for eval,
// which our strict security policy reports as a violation.
const flag = z.boolean();
const perEvent = z.object({ push: flag.optional(), email: flag.optional() }).strict();

/** What the Settings page sends. Unknown events or fields are rejected. */
export const prefsInputSchema = z
  .object({
    scope: z.enum(['all', 'mine']),
    events: z.object(Object.fromEntries(EVENT_KEYS.map(k => [k, perEvent.optional()])) as Record<EventKey, z.ZodOptional<typeof perEvent>>).strict(),
  })
  .strict();
export type PrefsInput = z.infer<typeof prefsInputSchema>;
