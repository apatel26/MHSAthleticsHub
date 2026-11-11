import { api, readJson } from '@/lib/http';
import { createMessage, listMessages } from '@/lib/messages';
import { audit } from '@/lib/audit';
import { notifyQuote } from '@/lib/notify';
import { messageInputSchema } from '@/lib/schemas';

export const GET = api({ auth: 'user' }, async () => ({ messages: await listMessages() }));

export const POST = api({ auth: 'user' }, async ({ req, user }) => {
  const input = await readJson(req, messageInputSchema);
  const message = await createMessage(input, user.id);
  await audit({ id: user.id, username: user.username }, 'message.create', 'message', message.id);
  notifyQuote('added', message.text, user);
  return { message };
});
