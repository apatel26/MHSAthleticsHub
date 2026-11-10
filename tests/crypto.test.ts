import { afterEach, describe, expect, it, vi } from 'vitest';
import { blindIndex, CryptoError, decrypt, decryptJson, decryptOpt, encrypt, encryptJson, encryptOpt, safeEqualHex, sha256Hex } from '@/lib/crypto';

afterEach(() => vi.unstubAllEnvs());

describe('encrypt / decrypt', () => {
  it('round-trips text, including unicode and empty strings', () => {
    for (const text of ['hello', 'Back Squat 5×5 @ 75%', '日本語 🏋️', '', 'a'.repeat(10_000)]) {
      expect(decrypt(encrypt(text, 'ath_users.email'), 'ath_users.email')).toBe(text);
    }
  });

  it('uses a fresh random IV every time and never leaks the plaintext', () => {
    const a = encrypt('secret workout', 'col');
    const b = encrypt('secret workout', 'col');
    expect(a).not.toBe(b);
    expect(a.startsWith('v1.')).toBe(true);
    expect(a).not.toContain('secret');
  });

  it('rejects tampered ciphertext', () => {
    const [v, iv, tag, ct] = encrypt('hello', 'col').split('.');
    const flipped = Buffer.from(ct, 'base64url');
    flipped[0] ^= 0xff;
    expect(() => decrypt([v, iv, tag, flipped.toString('base64url')].join('.'), 'col')).toThrow(CryptoError);
    const badTag = Buffer.from(tag, 'base64url');
    badTag[0] ^= 0xff;
    expect(() => decrypt([v, iv, badTag.toString('base64url'), ct].join('.'), 'col')).toThrow(CryptoError);
  });

  it('refuses ciphertext moved to a different column (AAD binding)', () => {
    const token = encrypt('alice@example.com', 'ath_users.email');
    expect(() => decrypt(token, 'ath_users.full_name')).toThrow(CryptoError);
  });

  it('rejects malformed values instead of returning them (no plaintext passthrough)', () => {
    for (const bad of ['plain text', '', 'v1.a.b', 'v2.a.b.c', 'v1.a.b.c.d', 'v1...', 'v1.AAAA.AAAA.AAAA']) {
      expect(() => decrypt(bad, 'col')).toThrow(CryptoError);
    }
  });

  it('fails closed when the key is missing or malformed', () => {
    vi.stubEnv('ENCRYPTION_KEY', '');
    expect(() => encrypt('x', 'col')).toThrow(/ENCRYPTION_KEY/);
    vi.stubEnv('ENCRYPTION_KEY', 'too-short');
    expect(() => encrypt('x', 'col')).toThrow(/64 hex/);
  });

  it('cannot decrypt with a different key', () => {
    const token = encrypt('hello', 'col');
    vi.stubEnv('ENCRYPTION_KEY', 'f'.repeat(64));
    expect(() => decrypt(token, 'col')).toThrow(CryptoError);
  });

  it('round-trips JSON and handles optional values', () => {
    const plan = [{ type: 'block', seconds: 30, label: 'Squat' }];
    expect(decryptJson(encryptJson(plan, 'plan'), 'plan')).toEqual(plan);
    expect(encryptOpt(null, 'c')).toBeNull();
    expect(encryptOpt('', 'c')).toBeNull();
    expect(decryptOpt(null, 'c')).toBeNull();
    expect(decryptOpt(encryptOpt('x', 'c'), 'c')).toBe('x');
  });
});

describe('blindIndex', () => {
  it('is deterministic and ignores case and surrounding spaces', () => {
    expect(blindIndex('Alice@Example.com', 'email')).toBe(blindIndex('  alice@example.com ', 'email'));
  });
  it('is separated by context and differs per value', () => {
    expect(blindIndex('alice', 'username')).not.toBe(blindIndex('alice', 'email'));
    expect(blindIndex('alice', 'username')).not.toBe(blindIndex('bob', 'username'));
  });
  it('is a 64-char hex digest that does not contain the input', () => {
    const h = blindIndex('alice', 'username');
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).not.toContain('alice');
  });
  it('changes with the secret', () => {
    const a = blindIndex('alice', 'username');
    vi.stubEnv('BLIND_INDEX_SECRET', 'e'.repeat(64));
    expect(blindIndex('alice', 'username')).not.toBe(a);
  });
});

describe('helpers', () => {
  it('safeEqualHex compares in constant time and handles bad input', () => {
    const h = sha256Hex('x');
    expect(safeEqualHex(h, sha256Hex('x'))).toBe(true);
    expect(safeEqualHex(h, sha256Hex('y'))).toBe(false);
    expect(safeEqualHex(h, h.slice(2))).toBe(false);
    expect(safeEqualHex('zz', 'zz')).toBe(false);
  });
});
