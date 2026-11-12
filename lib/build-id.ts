// Isomorphic. Which deployment this code came from. next.config.mjs stamps the same value into the page code and into an
// `x-build-id` header on every API answer, so a page can tell when the server it talks to is running newer code.

/** Fixed when the app is built ("local" only if the build could not find a deployment id or a git commit). */
export const BUILD_ID: string = process.env.NEXT_PUBLIC_BUILD_ID || 'local';

/** The response header every /api answer carries (set in next.config.mjs). */
export const BUILD_HEADER = 'x-build-id';
