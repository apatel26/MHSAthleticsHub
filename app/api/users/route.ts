import { z } from 'zod';
import { api, readJson } from '@/lib/http';
import { createUser, listUsers, resolveCredentials, toPublic } from '@/lib/users';
import { loginEmail, sendMail } from '@/lib/email';
import { audit } from '@/lib/audit';
import { notifyPeople } from '@/lib/notify';
import { emailSchema, passwordOptionsSchema, personNameSchema, usernameSchema } from '@/lib/schemas';

const schema = z
  .object({ fullName: personNameSchema, email: emailSchema, username: usernameSchema, credentials: passwordOptionsSchema })
  .strict();

export const GET = api({ auth: 'user' }, async () => {
  return { users: await listUsers() };
});

// Every signed-in person is a full admin, so anyone can add a coach. Like JacketOps, the admin chooses how the login
// is set up: a generated temporary password or a typed one, whether the person must change it, and whether to email it.
export const POST = api({ auth: 'user' }, async ({ req, user }) => {
  const input = await readJson(req, schema);
  const cred = await resolveCredentials(input.credentials);
  const row = await createUser({
    username: input.username,
    fullName: input.fullName,
    email: input.email,
    passwordHash: cred.hash,
    mustChangePassword: cred.mustChange,
    loginNote: cred.note,
  });
  const created = toPublic(row);

  let emailSent = false;
  if (input.credentials.emailLogin) {
    const mail = loginEmail({ name: created.fullName, username: created.username, password: cred.password, mustChange: cred.mustChange, reset: false });
    emailSent = (await sendMail({ to: created.email, ...mail })).ok;
  }
  await audit({ id: user.id, username: user.username }, 'user.create', 'user', created.id, {
    username: created.username,
    mode: input.credentials.mode,
    mustChange: cred.mustChange,
    emailRequested: input.credentials.emailLogin,
    emailSent,
  });
  notifyPeople('added', created.fullName, user);
  // A generated temporary password is shown to the admin once (they can hand it over), exactly like JacketOps.
  return {
    user: created,
    emailRequested: input.credentials.emailLogin,
    emailSent,
    ...(input.credentials.mode === 'temp' ? { tempPassword: cred.password } : {}),
  };
});
