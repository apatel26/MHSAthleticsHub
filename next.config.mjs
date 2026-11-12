// Which deployment this build is. Vercel gives every deployment its own id (and the commit it was built from); a local build
// is just "local" and never asks a TV to reload. It is stamped into the page code (NEXT_PUBLIC_BUILD_ID) and into a header
// on every API answer, so a TV that is already open can tell the moment the server is running newer code, and reload itself
// (see components/useAutoUpdate.ts). Do not run commands such as `git` in here: in `next dev` that makes every page load
// trigger a rebuild, and the browser reloads forever.
const BUILD_ID = process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_GIT_COMMIT_SHA || process.env.VERCEL_URL || 'local';

/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  env: { NEXT_PUBLIC_BUILD_ID: BUILD_ID },
  // Security headers that do not depend on a per-request nonce.
  // The Content-Security-Policy (which needs a nonce) is set in proxy.ts.
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
          { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
        ],
      },
      {
        // API responses must never be cached by browsers, proxies or the CDN.
        source: '/api/:path*',
        // ...and every answer says which deployment it came from, so an open TV notices a new release (x-build-id).
        headers: [
          { key: 'Cache-Control', value: 'no-store, max-age=0' },
          { key: 'X-Build-Id', value: BUILD_ID },
        ],
      },
    ];
  },
};

export default nextConfig;
