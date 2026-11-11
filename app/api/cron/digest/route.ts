import { api } from '@/lib/http';
import { db } from '@/lib/db';
import { listForDate } from '@/lib/team-sessions';
import { listNotifyTargets } from '@/lib/users';
import { sendBatchMail } from '@/lib/email';
import { morningEmails, sendMorningPush } from '@/lib/notify';
import { purgeOldAttempts } from '@/lib/rate-limit';
import { ymdInTz } from '@/lib/time';

// Called once a morning by Vercel Cron (see vercel.json). Each person gets today's workouts the way they chose
// (email, push, both or neither; everything, or only the workouts where they are in charge of a group).
export const GET = api({ auth: 'cron' }, async () => {
  await purgeOldAttempts();

  const today = ymdInTz();
  const sessions = await listForDate(today);
  if (sessions.length === 0) return { ok: true, skipped: 'nothing scheduled today' };

  // Claim today's send first. If the cron fires twice, the second run hits the primary key and stops.
  const claim = await db().from('ath_digest_log').insert({ digest_date: today, recipients: 0 });
  if (claim.error) {
    if (claim.error.code === '23505') return { ok: true, skipped: 'already sent today' };
    console.error('[cron] claim failed:', claim.error.message);
    throw new Error('Database error: digest claim');
  }

  const targets = await listNotifyTargets();
  const emails = morningEmails(today, sessions, targets);
  if (emails.length > 0) {
    const result = await sendBatchMail(emails);
    if (!result.ok) {
      // Release the claim so a manual re-run can try again.
      await db().from('ath_digest_log').delete().eq('digest_date', today);
      throw new Error('Daily email failed to send');
    }
    await db().from('ath_digest_log').update({ recipients: emails.length }).eq('digest_date', today);
  }

  // Push comes last, so a retry after an email failure can never send it twice. It never throws.
  const push = await sendMorningPush(today, sessions, targets);
  return { ok: true, sent: emails.length, push };
});
