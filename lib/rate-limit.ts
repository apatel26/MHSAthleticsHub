import 'server-only';
import { db } from '@/lib/db';
import { ApiError } from '@/lib/errors';
import { blindIndex } from '@/lib/crypto';

/**
 * DB-backed failure counters. The subject (username, IP...) is stored only as a keyed hash.
 * `kind` namespaces the counter, e.g. 'login_user', 'login_ip', 'pair_ip', 'pair_all'.
 */
const hash = (kind: string, subject: string) => blindIndex(subject, `rl:${kind}`);

export async function assertNotLimited(kind: string, subject: string, maxFailures: number, windowMinutes: number): Promise<void> {
  const since = new Date(Date.now() - windowMinutes * 60_000).toISOString();
  const res = await db()
    .from('ath_login_attempts')
    .select('id', { count: 'exact', head: true })
    .eq('kind', kind)
    .eq('subject_hash', hash(kind, subject))
    .eq('success', false)
    .gte('created_at', since);
  if (res.error) {
    // Fail closed: if we cannot check, do not allow unlimited guessing.
    console.error('[rate-limit] check failed:', res.error.message);
    throw new ApiError(503, 'Please try again in a moment.');
  }
  if ((res.count ?? 0) >= maxFailures) {
    throw new ApiError(429, 'Too many attempts. Please wait a few minutes and try again.', 'RATE_LIMITED');
  }
}

export async function recordAttempt(kind: string, subject: string, success: boolean): Promise<void> {
  const res = await db().from('ath_login_attempts').insert({ kind, subject_hash: hash(kind, subject), success });
  if (res.error) console.error('[rate-limit] record failed:', res.error.message);
}

export async function clearFailures(kind: string, subject: string): Promise<void> {
  await db().from('ath_login_attempts').delete().eq('kind', kind).eq('subject_hash', hash(kind, subject)).eq('success', false);
}

export async function purgeOldAttempts(olderThanHours = 48): Promise<void> {
  const cutoff = new Date(Date.now() - olderThanHours * 3_600_000).toISOString();
  await db().from('ath_login_attempts').delete().lt('created_at', cutoff);
}
