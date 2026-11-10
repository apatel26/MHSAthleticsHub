import { api, ApiError } from '@/lib/http';
import { pushConfig } from '@/lib/env';
import { sendPush } from '@/lib/push';
import { TEST_MESSAGE } from '@/lib/push-messages';
import { assertNotLimited, recordAttempt } from '@/lib/rate-limit';

// The "Send me a test" button on the Settings page. It only ever goes to the signed-in person's own devices.
export const POST = api({ auth: 'user' }, async ({ user }) => {
  if (!pushConfig()) throw new ApiError(503, 'Push notifications are not set up on this site yet.', 'PUSH_NOT_CONFIGURED');

  // At most 6 tests per person per 5 minutes (each press counts, so button-mashing cannot hammer OneSignal).
  await assertNotLimited('push_test', user.id, 6, 5);
  await recordAttempt('push_test', user.id, false);

  const status = await sendPush([user.id], TEST_MESSAGE);
  if (status === 'sent') return { ok: true };
  if (status === 'no_device') {
    throw new ApiError(
      409,
      'No phone or computer is signed up for your account yet. Turn notifications on first, wait a few seconds, then try again.',
      'NO_DEVICE',
    );
  }
  throw new ApiError(502, 'The notification service did not accept the message. Please try again in a moment.', 'PUSH_FAILED');
});
