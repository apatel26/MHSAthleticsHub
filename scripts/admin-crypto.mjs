// Mirrors lib/crypto.ts exactly (format v1: AES-256-GCM, column name bound in as AAD, keyed blind index).
// tests/script-crypto.test.ts proves the two stay in sync, so edit both together.
import { createCipheriv, createHmac, randomBytes } from 'node:crypto';

export function encryptField(plaintext, aad, hexKey) {
  if (!/^[0-9a-fA-F]{64}$/.test(hexKey ?? '')) throw new Error('ENCRYPTION_KEY must be 64 hex characters');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(hexKey, 'hex'), iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv.toString('base64url'), tag.toString('base64url'), ct.toString('base64url')].join('.');
}

export function blindIndex(value, context, hexSecret) {
  if (!/^[0-9a-fA-F]{64}$/.test(hexSecret ?? '')) throw new Error('BLIND_INDEX_SECRET must be 64 hex characters');
  return createHmac('sha256', hexSecret).update(`${context}\u0000${value.trim().toLowerCase()}`).digest('hex');
}
