import { api, ApiError } from '@/lib/http';
import { findById, setPassword, toPublic } from '@/lib/users';
import { generateTempPassword, hashPassword } from '@/lib/password';
import { loginEmail, sendMail } from '@/lib/email';
import { audit } from '@/lib/audit';
import { idSchema } from '@/lib/schemas';

// Issues a new temporary password, signs the person out everywhere, and emails them.
export const POST = api<{ id: string }>({ auth: 'user' }, async ({ params, user }) => {
  const id = idSchema.safeParse(params.id);
  if (!id.success) throw new ApiError(404, 'User not found');
  if (id.data === user.id) throw new ApiError(400, 'Use Settings to change your own password');
  const target = await findById(id.data);
  if (!target) throw new ApiError(404, 'User not found');

  const tempPassword = generateTempPassword();
  const row = await setPassword(id.data, await hashPassword(tempPassword), true);
  const person = toPublic(row);
  const mail = loginEmail({ name: person.fullName, username: person.username, tempPassword, reset: true });
  const sent = await sendMail({ to: person.email, ...mail });
  await audit({ id: user.id, username: user.username }, 'user.reset_password', 'user', id.data, { emailSent: sent.ok });
  return { emailSent: sent.ok, ...(sent.ok ? {} : { tempPassword }) };
});
