import { api, ApiError, readJson } from '@/lib/http';
import { applyPreset, getPreset } from '@/lib/presets';
import { audit } from '@/lib/audit';
import { notifyCopiedDay } from '@/lib/notify';
import { assertNotLimited, recordAttempt } from '@/lib/rate-limit';
import { idSchema, presetApplySchema } from '@/lib/schemas';

// Puts a preset on the days a coach picked: one workout per day. Days that already hold the same workout are skipped.
export const POST = api<{ id: string }>({ auth: 'user' }, async ({ req, params, user }) => {
  const id = idSchema.safeParse(params.id);
  if (!id.success) throw new ApiError(404, 'Preset not found');

  // Up to 31 workouts per press, so cap the presses: 20 per person per 10 minutes.
  await assertNotLimited('preset_apply', user.id, 20, 10);
  await recordAttempt('preset_apply', user.id, false);

  const body = await readJson(req, presetApplySchema);
  const preset = await getPreset(id.data);
  if (!preset) throw new ApiError(404, 'Preset not found');

  const { created, skipped } = await applyPreset(preset, body.dates, { team: body.team, startTime: body.startTime }, user.id);
  await audit({ id: user.id, username: user.username }, 'preset.apply', 'preset', id.data, { added: created.length, skipped: skipped.length });

  // One notification per day that is today or tomorrow (nothing for later days), never one per workout.
  for (const date of new Set(created.map(s => s.date))) notifyCopiedDay(date, created.filter(s => s.date === date), user.id);
  return { sessions: created, skipped };
});
