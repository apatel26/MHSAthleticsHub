import { api, ApiError } from '@/lib/http';
import { pushConfig } from '@/lib/env';
import { listDevices } from '@/lib/push';
import { assertNotLimited, recordAttempt } from '@/lib/rate-limit';

// "Check this device" on the Settings page: which phones and computers the notification service has signed up for the
// signed-in person. Only ever their own devices, and never the push address (token) of any of them.
export const GET = api({ auth: 'user' }, async ({ user }) => {
  if (!pushConfig()) throw new ApiError(503, 'Push notifications are not set up on this site yet.', 'PUSH_NOT_CONFIGURED');

  // At most 20 checks per person per 5 minutes, so the button cannot be used to hammer OneSignal.
  await assertNotLimited('push_devices', user.id, 20, 5);
  await recordAttempt('push_devices', user.id, false);

  const devices = await listDevices(user.id);
  if (!devices) throw new ApiError(502, 'Could not reach the notification service. Please try again in a moment.', 'PUSH_FAILED');
  return { devices };
});
