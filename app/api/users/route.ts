import { z } from 'zod';
import { api, readJson } from '@/lib/http';
import { createUser, listUsers, toPublic } from '@/lib/users';
import { generateTempPassword, hashPassword } from '@/lib/password';
import { loginEmail, sendMail } from '@/lib/email';
import { audit } from '@/lib/audit';
import { emailSchema, personNameSchema, usernameSchema } from '@/lib/schemas';

const schema = z.object({ fullName: personNameSchema, email: emailSchema, username: usernameSchema }).strict();

export const GET = api({ auth: 'user' }, async () => {
  return { users: await listUsers() };
});

// Every signed-in person is a full admin, so anyone can add a coach. The new person gets a temporary
// password by email and must replace it at first sign-in.
export const POST = api({ auth: 'user' }, async ({ req, user }) => {
  const input = await readJson(req, schema);
  const tempPassword = generateTempPassword();
  const row = await createUser({
    username: input.username,
    fullName: input.fullName,
    email: input.email,
    passwordHash: await hashPassword(tempPassword),
    mustChangePassword: true,
  });
  const created = toPublic(row);
  const mail = loginEmail({ name: created.fullName, username: created.username, tempPassword, reset: false });
  const sent = await sendMail({ to: created.email, ...mail });
  await audit({ id: user.id, username: user.username }, 'user.create', 'user', created.id, { username: created.username, emailSent: sent.ok });
  // Only if the email could not be sent do we show the temporary password to the admin, once, so they can hand it over.
  return { user: created, emailSent: sent.ok, ...(sent.ok ? {} : { tempPassword }) };
});
