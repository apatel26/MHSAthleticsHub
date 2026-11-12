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

/**
 * Editing a workout. `groups` is optional here, and leaving it out keeps the groups the workout already has: they are
 * changed with the "Coaches on Site" button, so saving a new title can never wipe (or roll back) who is in charge.
 */
export const sessionUpdateSchema = z.object({ ...sessionInputSchema.shape, groups: groupsSchema.optional() }).strict();

/** "Coaches on Site" on a workout: replaces just its groups (an empty list takes them all off). */
export const groupsUpdateSchema = z.object({ groups: groupsSchema }).strict();

// Coach presets: a named set of groups and the coaches in charge of each, saved for reuse (see lib/group-presets.ts).
const groupPresetName = z.string().trim().min(1, 'Enter a name for the preset').max(60);
const groupPresetGroups = groupsSchema.refine(gs => gs.length >= 1, 'Add at least one group to save a preset');
export const groupPresetCreateSchema = z.object({ name: groupPresetName, groups: groupPresetGroups }).strict();
export const groupPresetUpdateSchema = z
  .object({ name: groupPresetName.optional(), groups: groupPresetGroups.optional() })
  .strict()
  .refine(v => v.name !== undefined || v.groups !== undefined, 'Nothing to change');

// Workout presets (see lib/presets.ts). A preset is always made from a saved workout, which the server reads itself,
// so the plan inside it can never be forged or oversized by the request.
export const folderInputSchema = z.object({ name: z.string().trim().min(1, 'Enter a folder name').max(40) }).strict();

export const presetCreateSchema = z
  .object({
    fromSessionId: idSchema,
    name: z.string().trim().min(1, 'Enter a name for the preset').max(80),
    folderId: idSchema.nullable().default(null),
  })
  .strict();

export const presetUpdateSchema = z
  .object({
    name: z.string().trim().min(1, 'Enter a name for the preset').max(80).optional(),
    folderId: idSchema.nullable().optional(),
  })
  .strict()
  .refine(v => v.name !== undefined || v.folderId !== undefined, 'Nothing to change');

/** The full order of one folder's presets (folderId null = presets in no folder), as the coach dragged it. */
export const presetReorderSchema = z
  .object({
    folderId: idSchema.nullable(),
    ids: z.array(idSchema).min(1).max(500),
  })
  .strict()
  .refine(v => new Set(v.ids).size === v.ids.length, 'Each preset can only be listed once');

export const presetApplySchema = z
  .object({
    dates: z.array(ymdSchema).min(1, 'Choose at least one day').max(31, 'Choose up to 31 days at a time'),
    team: z.string().trim().min(1, 'Enter a team').max(60).optional(),
    startTime: timeSchema.nullable().optional(),
  })
  .strict();

export const messageInputSchema = z
  .object({
    kind: z.enum(['quote', 'message']),
    text: z.string().trim().min(1, 'Enter some text').max(280),
    author: z.string().trim().max(80).default(''),
  })
  .strict();
