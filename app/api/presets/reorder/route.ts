import { api, readJson } from '@/lib/http';
import { reorderPresets } from '@/lib/presets';
import { audit } from '@/lib/audit';
import { assertNotLimited, recordAttempt } from '@/lib/rate-limit';
import { presetReorderSchema } from '@/lib/schemas';

// Drag and drop in the Presets panel: "these presets, in this order, in this folder". One call covers moving a preset up or
// down, and dropping one into another folder at a chosen spot.
export const POST = api({ auth: 'user' }, async ({ req, user }) => {
  await assertNotLimited('preset_reorder', user.id, 120, 5);
  await recordAttempt('preset_reorder', user.id, false);
  const input = await readJson(req, presetReorderSchema);
  const { ordered } = await reorderPresets(input.folderId, input.ids);
  await audit({ id: user.id, username: user.username }, 'preset.reorder', 'preset', undefined, { count: input.ids.length, folder: input.folderId !== null, ordered });
  // ordered false = the database could not keep the order (no sort_order column yet), only the folder moves were made.
  return { ok: true, ordered };
});
