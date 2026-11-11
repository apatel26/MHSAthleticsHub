import { api, ApiError, readJson } from '@/lib/http';
import { findById, getNotifyPrefs, saveNotifyPrefs } from '@/lib/users';
import { resolvePrefs } from '@/lib/notify-prefs';
import { prefsInputSchema } from '@/lib/notify-prefs-schema';
import { audit } from '@/lib/audit';

// What the signed-in person chose to be told about, by push and by email. Only ever their own choices.
export const GET = api({ auth: 'user' }, async ({ user }) => {
  const row = await findById(user.id);
  if (!row) throw new ApiError(404, 'User not found');
  return { prefs: getNotifyPrefs(row) };
});

// The whole set of choices is replaced each time. Unknown events or fields are rejected.
export const PUT = api({ auth: 'user' }, async ({ req, user }) => {
  const input = await readJson(req, prefsInputSchema);
  const prefs = await saveNotifyPrefs(user.id, resolvePrefs(input));
  await audit({ id: user.id, username: user.username }, 'user.notify_prefs', 'user', user.id);
  return { prefs };
});
