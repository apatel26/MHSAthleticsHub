import { api } from '@/lib/http';
import { BUILD_ID } from '@/lib/build-id';

// Which version of the app is live. Public and tiny on purpose: a TV that is waiting at the PIN screen (it does not poll
// anything else) asks this once a minute so it too reloads itself after a release.
export const GET = api({ auth: 'public' }, async () => ({ build: BUILD_ID }));
