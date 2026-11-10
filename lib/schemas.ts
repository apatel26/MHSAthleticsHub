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

export const sessionInputSchema = z
  .object({
    date: ymdSchema,
    startTime: timeSchema.nullable(),
    team: z.string().trim().min(1, 'Enter a team').max(60),
    title: z.string().trim().min(1, 'Enter a title').max(120),
    notes: z.string().trim().max(2000).default(''),
    plan: planSchema,
  })
  .strict();

export const messageInputSchema = z
  .object({
    kind: z.enum(['quote', 'message']),
    text: z.string().trim().min(1, 'Enter some text').max(280),
    author: z.string().trim().max(80).default(''),
  })
  .strict();
