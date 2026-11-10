import { api } from '@/lib/http';
import { db } from '@/lib/db';
import { listForDate, summarize } from '@/lib/team-sessions';
import { listDigestRecipients } from '@/lib/users';
import { digestEmail, sendBatchMail } from '@/lib/email';
import { sendMorningPush } from '@/lib/push';
import { purgeOldAttempts } from '@/lib/rate-limit';
import { ymdInTz } from '@/lib/time';

// Called once a morning by Vercel Cron (see vercel.json). Emails each opted-in coach today's workouts, then sends
// the morning push notification to everyone who turned notifications on.
export const GET = api({ auth: 'cron' }, async () => {
  await purgeOldAttempts();

  const today = ymdInTz();
  const sessions = (await listForDate(today)).map(summarize);
  if (sessions.length === 0) return { ok: true, skipped: 'nothing scheduled today' };

  // Claim today's send first. If the cron fires twice, the second run hits the primary key and stops.
  const claim = await db().from('ath_digest_log').insert({ digest_date: today, recipients: 0 });
  if (claim.error) {
    if (claim.error.code === '23505') return { ok: true, skipped: 'already sent today' };
    console.error('[cron] claim failed:', claim.error.message);
    throw new Error('Database error: digest claim');
  }

  const recipients = await listDigestRecipients();
  if (recipients.length > 0) {
    const result = await sendBatchMail(recipients.map(r => ({ to: r.email, ...digestEmail({ name: r.fullName, date: today, sessions }) })));
    if (!result.ok) {
      // Release the claim so a manual re-run can try again.
      await db().from('ath_digest_log').delete().eq('digest_date', today);
      throw new Error('Daily email failed to send');
    }
    await db().from('ath_digest_log').update({ recipients: recipients.length }).eq('digest_date', today);
  }

  // Push comes last, so a retry after an email failure can never send it twice. It never throws.
  const push = await sendMorningPush(today, sessions.map(s => s.team));
  return { ok: true, sent: recipients.length, push };
});
