import 'server-only';
import bcrypt from 'bcryptjs';
import { randomInt } from 'node:crypto';

const ROUNDS = 12;
/** bcrypt silently ignores everything after 72 bytes, so longer passwords are rejected outright. */
export const MAX_PASSWORD_BYTES = 72;
export const MIN_PASSWORD_LENGTH = 4;

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, ROUNDS);
}

let dummy: Promise<string> | null = null;

/**
 * Compare a password to a stored hash. When there is no hash (unknown user), a real bcrypt comparison
 * still runs against a throwaway hash, so response time does not reveal which usernames exist.
 */
export async function verifyPassword(password: string, hash: string | null): Promise<boolean> {
  if (Buffer.byteLength(password) > MAX_PASSWORD_BYTES) return false;
  if (hash === null) {
    dummy ??= bcrypt.hash('not-a-real-password', ROUNDS);
    await bcrypt.compare(password, await dummy);
    return false;
  }
  return bcrypt.compare(password, hash);
}

/**
 * Returns a message describing what is wrong, or null if the password is acceptable.
 * The department chose a simple rule: anything goes as long as it is at least 4 characters. The only other limit is
 * technical: bcrypt ignores everything after 72 bytes, so longer passwords are refused instead of silently truncated.
 * Sign-in rate limiting is what protects short passwords from guessing.
 */
export function passwordProblem(password: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (Buffer.byteLength(password) > MAX_PASSWORD_BYTES) return `Use at most ${MAX_PASSWORD_BYTES} characters.`;
  return null;
}

// No 0/O/1/l/I so a temporary password can be read aloud or typed from an email without mistakes.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

/** e.g. "Kq7m-Zt4p-Wn9x" (12 random characters, about 70 bits). Always contains upper, lower and a digit. */
export function generateTempPassword(): string {
  for (;;) {
    const chars = Array.from({ length: 12 }, () => ALPHABET[randomInt(ALPHABET.length)]);
    const s = chars.join('');
    if (/[A-Z]/.test(s) && /[a-z]/.test(s) && /[2-9]/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
  }
}
