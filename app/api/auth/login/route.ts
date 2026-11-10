import { z } from 'zod';
import { api, ApiError, readJson } from '@/lib/http';
import { findByUsername, normalizeUsername, recordLogin, toPublic } from '@/lib/users';
import { verifyPassword } from '@/lib/password';
import { assertNotLimited, clearFailures, recordAttempt } from '@/lib/rate-limit';
import { startSession } from '@/lib/auth';
import { audit } from '@/lib/audit';

const schema = z
  .object({ username: z.string().trim().min(1).max(64), password: z.string().min(1).max(200) })
  .strict();

export const POST = api({ auth: 'public' }, async ({ req, ip }) => {
  const { username, password } = await readJson(req, schema);
  const uname = normalizeUsername(username);

  // 5 wrong passwords per username and 20 per IP in 15 minutes.
  await assertNotLimited('login_ip', ip, 20, 15);
  await assertNotLimited('login_user', uname, 5, 15);

  const row = await findByUsername(uname);
  const usable = row && row.active ? row : null;
  // Always runs a real bcrypt comparison, even for unknown users, so timing does not reveal valid usernames.
  const ok = await verifyPassword(password, usable ? usable.password_hash : null);
  if (!usable || !ok) {
    await recordAttempt('login_user', uname, false);
    await recordAttempt('login_ip', ip, false);
    throw new ApiError(401, 'Incorrect username or password');
  }

  await clearFailures('login_user', uname);
  await recordLogin(usable.id);
  await startSession(usable);
  await audit({ id: usable.id, username: toPublic(usable).username }, 'auth.login');
  return { ok: true, mustChangePassword: usable.must_change_password };
});
