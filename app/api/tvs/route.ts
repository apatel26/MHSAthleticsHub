import { z } from 'zod';
import { api, readJson } from '@/lib/http';
import { createTv, listTvs } from '@/lib/tv';
import { audit } from '@/lib/audit';

const schema = z.object({ name: z.string().trim().min(1, 'Enter a name').max(60) }).strict();

export const GET = api({ auth: 'user' }, async () => ({ tvs: await listTvs() }));

// Creates a TV and returns its one-time pairing PIN. The PIN is shown once and valid for 24 hours.
export const POST = api({ auth: 'user' }, async ({ req, user }) => {
  const { name } = await readJson(req, schema);
  const { tv, pin } = await createTv(name, user.id);
  await audit({ id: user.id, username: user.username }, 'tv.create', 'tv', tv.id);
  return { tv, pin };
});
