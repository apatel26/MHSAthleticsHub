import { api, ApiError, readJson } from '@/lib/http';
import { findById, resolveCredentials, setPassword, toPublic } from '@/lib/users';
import { loginEmail, sendMail } from '@/lib/email';
import { notifyPassword } from '@/lib/notify';
import { audit } from '@/lib/audit';
import { idSchema, passwordOptionsSchema } from '@/lib/schemas';

// Sets a new password (generated or typed, like JacketOps' "Resend Login"), signs the person out everywhere,
// and optionally emails them the new login. An empty body means "generate a temporary password".
export const POST = api<{ id: string }>({ auth: 'user' }, async ({ req, params, user }) => {
  const id = idSchema.safeParse(params.id);
  if (!id.success) throw new ApiError(404, 'User not found');
  if (id.data === user.id) throw new ApiError(400, 'Use Settings to change your own password');
  const target = await findById(id.data);
  if (!target) throw new ApiError(404, 'User not found');

  const opts = await readJson(req, passwordOptionsSchema);
  const cred = await resolveCredentials(opts);
  const row = await setPassword(id.data, cred.hash, cred.mustChange, cred.note);
  const person = toPublic(row);

  let emailSent = false;
  if (opts.emailLogin) {
    const mail = loginEmail({ name: person.fullName, username: person.username, password: cred.password, mustChange: cred.mustChange, reset: true });
    emailSent = (await sendMail({ to: person.email, ...mail })).ok;
  }
  await audit({ id: user.id, username: user.username }, 'user.reset_password', 'user', id.data, {
    mode: opts.mode,
    mustChange: cred.mustChange,
    emailRequested: opts.emailLogin,
    emailSent,
  });
  if (!opts.emailLogin) notifyPassword('reset', id.data); // the login email already tells them; otherwise a security notice does
  return { emailRequested: opts.emailLogin, emailSent, ...(opts.mode === 'temp' ? { tempPassword: cred.password } : {}) };
});
