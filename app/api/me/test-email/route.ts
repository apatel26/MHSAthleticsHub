import { api, ApiError } from '@/lib/http';
import { emailEnabled, isRealEmail, noticeEmail, sendMail } from '@/lib/email';
import { assertNotLimited, recordAttempt } from '@/lib/rate-limit';

// The "Send me a test email" button on the Settings page. It only ever goes to the signed-in person's own address,
// so it also proves that email works end to end for them.
export const POST = api({ auth: 'user' }, async ({ user }) => {
  if (!emailEnabled()) throw new ApiError(503, 'Email is not set up on this site yet.', 'EMAIL_NOT_CONFIGURED');
  if (!isRealEmail(user.email)) {
    throw new ApiError(400, 'Your email address is only a placeholder. Enter your real address under Profile, save it, then try again.', 'PLACEHOLDER_EMAIL');
  }

  // At most 3 tests per person per 10 minutes (each press counts).
  await assertNotLimited('email_test', user.id, 3, 10);
  await recordAttempt('email_test', user.id, false);

  const mail = noticeEmail({
    name: user.fullName,
    title: 'Test email from MHS Athletics Hub',
    body: 'If you can read this, email notifications are working for your account. Choose what you get under Settings, Notifications.',
    path: '/dashboard/settings',
    settingLabel: 'Send me a test email',
    cta: 'Open Settings',
  });
  const result = await sendMail({ to: user.email, ...mail });
  if (!result.ok) throw new ApiError(502, 'The email service did not accept the message. Please try again in a moment.', 'EMAIL_FAILED');
  return { ok: true };
});
