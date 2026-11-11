import { z } from 'zod';
import { expandPlan, MAX_DEPTH, type PlanNode } from '@/lib/timer/engine';

const text = (max: number) => z.string().trim().max(max);

const blockSchema = z
  .object({
    type: z.literal('block'),
    id: z.string().min(1).max(40),
    label: text(80),
    kind: z.enum(['prep', 'work', 'rest', 'other']),
    seconds: z.number().int().min(0).max(21600),
    manual: z.boolean().optional(),
    exercises: z
      .array(
        z
          .object({
            name: text(120).min(1),
            reps: text(60).optional(),
            notes: text(300).optional(),
            side: z.enum(['both', 'left', 'right']),
          })
          .strict(),
      )
      .max(12)
      .optional(),
    notes: text(300).optional(),
  })
  .strict()
  .refine(b => b.manual === true || b.seconds >= 1, { message: 'A timed block needs at least 1 second' });

export const nodeSchema: z.ZodType<PlanNode> = z.lazy(() =>
  z.union([
    blockSchema,
    z
      .object({
        type: z.literal('group'),
        id: z.string().min(1).max(40),
        label: text(80).optional(),
        repeat: z.number().int().min(1).max(99),
        children: z.array(nodeSchema).min(1).max(50),
      })
      .strict(),
  ]),
);

export const planSchema = z
  .array(nodeSchema)
  .min(1, 'Add at least one block')
  .max(100)
  .superRefine((plan, ctx) => {
    try {
      const steps = expandPlan(plan);
      if (steps.length === 0) ctx.addIssue({ code: 'custom', message: 'The plan has no blocks' });
    } catch (e) {
      ctx.addIssue({ code: 'custom', message: e instanceof Error ? e.message : `Plan is invalid (max nesting ${MAX_DEPTH})` });
    }
  });

/** Commands accepted from browsers. `start` names a saved session; the server builds the steps itself. */
export const commandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('start'), sessionId: z.string().uuid() }).strict(),
  z.object({ type: z.literal('pause') }).strict(),
  z.object({ type: z.literal('resume') }).strict(),
  z.object({ type: z.literal('next') }).strict(),
  z.object({ type: z.literal('prev') }).strict(),
  z.object({ type: z.literal('restart') }).strict(),
  z.object({ type: z.literal('add'), seconds: z.number().int().min(-3600).max(3600) }).strict(),
  z.object({ type: z.literal('switch') }).strict(),
  z.object({ type: z.literal('stop') }).strict(),
]);

export type ClientCommand = z.infer<typeof commandSchema>;
