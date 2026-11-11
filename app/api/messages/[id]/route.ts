import { z } from 'zod';
import { api, ApiError, readJson } from '@/lib/http';
import { deleteMessage, listMessages, updateMessage } from '@/lib/messages';
import { notifyEnabled, notifyQuote } from '@/lib/notify';
import { audit } from '@/lib/audit';
import { idSchema } from '@/lib/schemas';

const patchSchema = z
  .object({
    kind: z.enum(['quote', 'message']).optional(),
    text: z.string().trim().min(1).max(280).optional(),
    author: z.string().trim().max(80).optional(),
    active: z.boolean().optional(),
  })
  .strict();

function parseId(raw: string): string {
  const id = idSchema.safeParse(raw);
  if (!id.success) throw new ApiError(404, 'Message not found');
  return id.data;
}

export const PATCH = api<{ id: string }>({ auth: 'user' }, async ({ req, params, user }) => {
  const id = parseId(params.id);
  const patch = await readJson(req, patchSchema);
  if (Object.keys(patch).length === 0) throw new ApiError(400, 'Nothing to update');
  const message = await updateMessage(id, patch);
  await audit({ id: user.id, username: user.username }, 'message.update', 'message', id);
  return { message };
});

export const DELETE = api<{ id: string }>({ auth: 'user' }, async ({ params, user }) => {
  const id = parseId(params.id);
  const before = notifyEnabled() ? (await listMessages()).find(m => m.id === id) : undefined; // its text, for the notice, before it is gone
  await deleteMessage(id);
  await audit({ id: user.id, username: user.username }, 'message.delete', 'message', id);
  if (before) notifyQuote('removed', before.text, user);
  return { ok: true };
});
