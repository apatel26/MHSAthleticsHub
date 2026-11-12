import { api, readJson } from '@/lib/http';
import { createGroupPreset, listGroupPresets } from '@/lib/group-presets';
import { audit } from '@/lib/audit';
import { groupPresetCreateSchema } from '@/lib/schemas';

// The coach presets shown on the left of "Coaches on Site". 503 GROUP_PRESETS_NOT_READY until the database has the table.
export const GET = api({ auth: 'user' }, async () => ({ presets: await listGroupPresets() }));

// "Save as preset" inside Coaches on Site: keeps this set of groups and coaches under a name. Never touches a workout.
export const POST = api({ auth: 'user' }, async ({ req, user }) => {
  const input = await readJson(req, groupPresetCreateSchema);
  const preset = await createGroupPreset(input, user.id);
  await audit({ id: user.id, username: user.username }, 'group_preset.create', 'group_preset', preset.id, { groups: input.groups.length });
  return { preset };
});
