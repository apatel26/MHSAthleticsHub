import { api } from '@/lib/http';
import { endSession } from '@/lib/auth';

// Public on purpose: signing out must work even if the session is already invalid. The same-origin check still applies.
export const POST = api({ auth: 'public' }, async () => {
  await endSession();
  return { ok: true };
});
