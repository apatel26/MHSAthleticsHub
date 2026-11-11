import { z } from 'zod';
import { isYmd } from '@/lib/time';
import { planSchema } from '@/lib/timer/schema';
import { THEME_IDS } from '@/lib/themes';

// Reusable validators. Every API route validates its input with these (zod), and unknown keys are rejected.
export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9._-]{2,31}$/, 'Username must be 3-32 characters: letters, numbers, dot, dash or underscore');

export const emailSchema = z.string().trim().toLowerCase().email('Enter a valid email address').max(254);
export const personNameSchema = z.string().trim().min(1, 'Enter a name').max(80);
export const idSchema = z.string().uuid();
export const ymdSchema = z.string().refine(isYmd, 'Use a real date (YYYY-MM-DD)');
export const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 14:30');
export const themeSchema = z.enum(THEME_IDS);

/**
 * How a new (or reset) login is set up, like JacketOps:
 *  - mode 'temp': generate a temporary password; the person must choose their own at first sign-in
 *  - mode 'custom': the admin types the password; requireChange decides whether they must replace it
 *  - note: optional message shown on the first-login screen (only when a change is required)
 *  - emailLogin: email the username and password to the person
 */
export const passwordOptionsSchema = z
  .object({
    mode: z.enum(['temp', 'custom']).default('temp'),
    password: z.string().max(200).optional(),
    requireChange: z.boolean().default(true),
    note: z.string().trim().max(200).default(''),
    emailLogin: z.boolean().default(false),
  })
  .strict();
export type PasswordOptions = z.infer<typeof passwordOptionsSchema>;

/** A group of athletes in a workout and the coaches in charge of it (one or several). */
export const groupSchema = z
  .object({
    id: z.string().min(1).max(40),
    name: z.string().trim().min(1, 'Give each group a name').max(40),
    coachIds: z.array(idSchema).max(30),
  })
  .strict()
  .transform(g => ({ ...g, coachIds: [...new Set(g.coachIds)] }));

export const groupsSchema = z
  .array(groupSchema)
  .max(12, 'A workout can have up to 12 groups')
  .refine(gs => new Set(gs.map(g => g.name.toLowerCase())).size === gs.length, 'Give each group a different name');

export const sessionInputSchema = z
  .object({
    date: ymdSchema,
    startTime: timeSchema.nullable(),
    team: z.string().trim().min(1, 'Enter a team').max(60),
    title: z.string().trim().min(1, 'Enter a title').max(120),
    notes: z.string().trim().max(2000).default(''),
    plan: planSchema,
    groups: groupsSchema.default([]),
  })
  .strict();

export const messageInputSchema = z
  .object({
    kind: z.enum(['quote', 'message']),
    text: z.string().trim().min(1, 'Enter some text').max(280),
    author: z.string().trim().max(80).default(''),
  })
  .strict();
