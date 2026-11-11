import { z } from 'zod';
import { api, ApiError, readJson } from '@/lib/http';
import { countActiveUsers, deleteUser, findById, toPublic, updateProfile } from '@/lib/users';
import { audit } from '@/lib/audit';
import { notifyPeople } from '@/lib/notify';
import { emailSchema, idSchema, personNameSchema } from '@/lib/schemas';

const patchSchema = z
  .object({ fullName: personNameSchema.optional(), email: emailSchema.optional(), active: z.boolean().optional() })
  .strict();

/** Never allow the last active account to be removed or locked: that would lock everyone out. */
async function assertNotLastActive(target: { active: boolean }): Promise<void> {
  if (target.active && (await countActiveUsers()) <= 1) {
    throw new ApiError(400, 'You cannot remove the last active account');
  }
}

export const PATCH = api<{ id: string }>({ auth: 'user' }, async ({ req, params, user }) => {
  const id = idSchema.safeParse(params.id);
  if (!id.success) throw new ApiError(404, 'User not found');
  const patch = await readJson(req, patchSchema);
  if (Object.keys(patch).length === 0) throw new ApiError(400, 'Nothing to update');
  const target = await findById(id.data);
  if (!target) throw new ApiError(404, 'User not found');
  if (patch.active === false) {
    if (id.data === user.id) throw new ApiError(400, 'You cannot deactivate your own account');
    await assertNotLastActive(target);
  }
  const row = await updateProfile(id.data, patch);
  await audit({ id: user.id, username: user.username }, 'user.update', 'user', id.data, { fields: Object.keys(patch) });
  if (patch.active === false) notifyPeople('deactivated', toPublic(row).fullName, user);
  else if (patch.active === true && !target.active) notifyPeople('reactivated', toPublic(row).fullName, user);
  return { user: toPublic(row) };
});

export const DELETE = api<{ id: string }>({ auth: 'user' }, async ({ params, user }) => {
  const id = idSchema.safeParse(params.id);
  if (!id.success) throw new ApiError(404, 'User not found');
  if (id.data === user.id) throw new ApiError(400, 'You cannot delete your own account');
  const target = await findById(id.data);
  if (!target) throw new ApiError(404, 'User not found');
  await assertNotLastActive(target);
  const name = toPublic(target).fullName; // for the notice, before the account is gone
  await deleteUser(id.data);
  await audit({ id: user.id, username: user.username }, 'user.delete', 'user', id.data);
  notifyPeople('removed', name, user);
  return { ok: true };
});
