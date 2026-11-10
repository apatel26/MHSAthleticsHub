import 'server-only';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { secrets } from '@/lib/env';

/**
 * Field-level encryption: AES-256-GCM.
 * Format: v1.<iv>.<tag>.<ciphertext>  (all base64url)
 *
 * Unlike a "best effort" helper, this FAILS CLOSED: a missing/invalid key or a value that does not
 * authenticate throws. It never falls back to plaintext. `aad` (e.g. "ath_users.email") is bound into
 * the authentication tag, so a ciphertext copied into a different column will not decrypt.
 */
const VERSION = 'v1';

function key(): Buffer {
  return Buffer.from(secrets.encryption(), 'hex');
}

export class CryptoError extends Error {}

export function encrypt(plaintext: string, aad: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString('base64url'), tag.toString('base64url'), ct.toString('base64url')].join('.');
}

export function decrypt(token: string, aad: string): string {
  const parts = typeof token === 'string' ? token.split('.') : [];
  if (parts.length !== 4 || parts[0] !== VERSION) throw new CryptoError('Malformed ciphertext');
  try {
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const ct = Buffer.from(parts[3], 'base64url');
    if (iv.length !== 12 || tag.length !== 16) throw new CryptoError('Malformed ciphertext');
    const decipher = createDecipheriv('aes-256-gcm', key(), iv);
    decipher.setAAD(Buffer.from(aad, 'utf8'));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  } catch (e) {
    if (e instanceof CryptoError) throw e;
    throw new CryptoError('Decryption failed');
  }
}

export function encryptJson(value: unknown, aad: string): string {
  return encrypt(JSON.stringify(value), aad);
}

export function decryptJson<T>(token: string, aad: string): T {
  return JSON.parse(decrypt(token, aad)) as T;
}

/** Nullable helpers for optional columns. */
export const encryptOpt = (v: string | null | undefined, aad: string): string | null =>
  v === null || v === undefined || v === '' ? null : encrypt(v, aad);
export const decryptOpt = (v: string | null | undefined, aad: string): string | null =>
  v === null || v === undefined ? null : decrypt(v, aad);

/** Deterministic keyed hash for equality lookups on encrypted columns (and for hashing IPs). */
export function blindIndex(value: string, context: string): string {
  return createHmac('sha256', secrets.blindIndex())
    .update(`${context}\u0000${value.trim().toLowerCase()}`)
    .digest('hex');
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Constant-time comparison of two hex strings of equal length. */
export function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0 || a.length % 2 !== 0) return false;
  // Buffer.from(..., 'hex') silently stops at the first invalid character, so validate explicitly.
  if (!/^[0-9a-fA-F]+$/.test(a) || !/^[0-9a-fA-F]+$/.test(b)) return false;
  try {
    return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}
