import { z } from 'zod';
import { api, ApiError, readJson } from '@/lib/http';
import { findById, setPassword } from '@/lib/users';
import { hashPassword, passwordProblem, verifyPassword } from '@/lib/password';
import { assertNotLimited, clearFailures, recordAttempt } from '@/lib/rate-limit';
import { startSession } from '@/lib/auth';
import { notifyPassword } from '@/lib/notify';
import { audit } from '@/lib/audit';

const schema = z
  .object({ currentPassword: z.string().min(1).max(200), newPassword: z.string().min(1).max(200) })
  .strict();

// allowPasswordChange: this is the one route a person with a temporary password may use.
export const POST = api({ auth: 'user', allowPasswordChange: true }, async ({ req, user }) => {
  const { currentPassword, newPassword } = await readJson(req, schema);

  await assertNotLimited('pwchange_user', user.id, 5, 15);
  const row = await findById(user.id);
  if (!row || !(await verifyPassword(currentPassword, row.password_hash))) {
    await recordAttempt('pwchange_user', user.id, false);
    throw new ApiError(400, 'Your current password is not correct');
  }
  await clearFailures('pwchange_user', user.id);

  if (newPassword === currentPassword) throw new ApiError(400, 'Choose a password that is different from the current one');
  const problem = passwordProblem(newPassword);
  if (problem) throw new ApiError(400, problem, 'WEAK_PASSWORD');

  // Bumps session_version: every other device is signed out. This device gets a fresh session below.
  const updated = await setPassword(user.id, await hashPassword(newPassword), false);
  await startSession(updated);
  await audit({ id: user.id, username: user.username }, 'auth.change_password');
  notifyPassword('changed', user.id); // a security notice, in case it was not them
  return { ok: true };
});
