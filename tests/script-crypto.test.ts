import { describe, expect, it } from 'vitest';
import { blindIndex as scriptBlind, encryptField } from '../scripts/admin-crypto.mjs';
import { blindIndex, decrypt } from '@/lib/crypto';

const KEY = '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff';
const BLIND = 'ffeeddccbbaa99887766554433221100ffeeddccbbaa99887766554433221100';

// The create-admin script re-implements the encryption format. If these ever fail, the first admin
// would be created in a form the app cannot read, so keep scripts/admin-crypto.mjs and lib/crypto.ts in sync.
describe('create-admin script crypto matches the app', () => {
  it('produces ciphertext the app can decrypt (and only for the same column)', () => {
    const token = encryptField('hub.admin@example.com', 'ath_users.email', KEY);
    expect(decrypt(token, 'ath_users.email')).toBe('hub.admin@example.com');
    expect(() => decrypt(token, 'ath_users.username')).toThrow();
  });

  it('produces the same blind index as the app, ignoring case and spaces', () => {
    expect(scriptBlind('  Admin ', 'username', BLIND)).toBe(blindIndex('admin', 'username'));
    expect(scriptBlind('A@B.com', 'email', BLIND)).toBe(blindIndex('a@b.com', 'email'));
  });

  it('rejects malformed keys instead of encrypting with a weak one', () => {
    expect(() => encryptField('x', 'col', 'short')).toThrow(/64 hex/);
    expect(() => scriptBlind('x', 'col', '')).toThrow(/64 hex/);
  });
});
