import { z } from 'zod';
import { api, ApiError, readJson } from '@/lib/http';
import { toPublic, updateProfile } from '@/lib/users';
import { emailSchema, personNameSchema, themeSchema } from '@/lib/schemas';

const schema = z
  .object({ theme: themeSchema.optional(), digestEnabled: z.boolean().optional(), fullName: personNameSchema.optional(), email: emailSchema.optional() })
  .strict();

export const GET = api({ auth: 'user', allowPasswordChange: true }, async ({ user }) => {
  const { sessionVersion: _sv, ...publicUser } = user;
  void _sv;
  return { user: publicUser };
});

export const PATCH = api({ auth: 'user' }, async ({ req, user }) => {
  const patch = await readJson(req, schema);
  if (Object.keys(patch).length === 0) throw new ApiError(400, 'Nothing to update');
  const row = await updateProfile(user.id, patch);
  return { user: toPublic(row) };
});
