import 'server-only';
import { db, must } from '@/lib/db';
import { ApiError } from '@/lib/errors';
import { decrypt, decryptOpt, encrypt, encryptOpt } from '@/lib/crypto';

const AAD = { text: 'ath_messages.text', author: 'ath_messages.author' } as const;

interface Row {
  id: string;
  kind: 'quote' | 'message';
  text_enc: string;
  author_enc: string | null;
  active: boolean;
  created_at: string;
}

export interface Message {
  id: string;
  kind: 'quote' | 'message';
  text: string;
  author: string;
  active: boolean;
  createdAt: string;
}

const SELECT = 'id,kind,text_enc,author_enc,active,created_at';

const toMessage = (r: Row): Message => ({
  id: r.id,
  kind: r.kind,
  text: decrypt(r.text_enc, AAD.text),
  author: decryptOpt(r.author_enc, AAD.author) ?? '',
  active: r.active,
  createdAt: r.created_at,
});

export async function listMessages(onlyActive = false): Promise<Message[]> {
  let q = db().from('ath_messages').select(SELECT).order('created_at', { ascending: true });
  if (onlyActive) q = q.eq('active', true);
  return ((must(await q, 'list messages') ?? []) as Row[]).map(toMessage);
}

export async function createMessage(input: { kind: 'quote' | 'message'; text: string; author: string }, userId: string): Promise<Message> {
  const res = await db()
    .from('ath_messages')
    .insert({ kind: input.kind, text_enc: encrypt(input.text.trim(), AAD.text), author_enc: encryptOpt(input.author.trim(), AAD.author), created_by: userId })
    .select(SELECT)
    .single();
  return toMessage(must(res, 'create message') as Row);
}

export async function updateMessage(
  id: string,
  patch: { kind?: 'quote' | 'message'; text?: string; author?: string; active?: boolean },
): Promise<Message> {
  const update: Record<string, unknown> = {};
  if (patch.kind !== undefined) update.kind = patch.kind;
  if (patch.text !== undefined) update.text_enc = encrypt(patch.text.trim(), AAD.text);
  if (patch.author !== undefined) update.author_enc = encryptOpt(patch.author.trim(), AAD.author);
  if (patch.active !== undefined) update.active = patch.active;
  const res = await db().from('ath_messages').update(update).eq('id', id).select(SELECT).maybeSingle();
  const row = must(res, 'update message') as Row | null;
  if (!row) throw new ApiError(404, 'Message not found');
  return toMessage(row);
}

export async function deleteMessage(id: string): Promise<void> {
  const res = await db().from('ath_messages').delete().eq('id', id).select('id');
  if (!(must(res, 'delete message') as unknown[]).length) throw new ApiError(404, 'Message not found');
}
