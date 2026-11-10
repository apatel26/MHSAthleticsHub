import 'server-only';

/** True only on Vercel's production environment. Everything else (preview, local) uses the preview database. */
export function isProduction(): boolean {
  return process.env.VERCEL_ENV === 'production';
}

function need(name: string): string {
  const v = process.env[name];
  if (!v || !v.trim()) throw new Error(`Missing required environment variable: ${name}`);
  return v.trim();
}

function needHex32(name: string): string {
  const v = need(name);
  if (!/^[0-9a-fA-F]{64}$/.test(v)) {
    throw new Error(`${name} must be 64 hex characters (generate with: openssl rand -hex 32)`);
  }
  return v;
}

export function dbConfig(): { url: string; key: string } {
  const prod = isProduction();
  const url = prod ? need('SUPABASE_URL') : need('PREVIEW_SUPABASE_URL');
  const key = prod ? need('SUPABASE_SECRET_KEY') : need('PREVIEW_SUPABASE_SECRET_KEY');
  // Safety net: local and preview must never touch the production database.
  const prodUrl = process.env.SUPABASE_URL?.trim();
  if (!prod && prodUrl && url === prodUrl) {
    throw new Error('Refusing to use the production database outside production');
  }
  return { url, key };
}

export const secrets = {
  session: () => needHex32('SESSION_SECRET'),
  encryption: () => needHex32('ENCRYPTION_KEY'),
  blindIndex: () => needHex32('BLIND_INDEX_SECRET'),
  cron: () => need('CRON_SECRET'),
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * OneSignal push settings, or null when push is not set up (every push feature then stays off and nothing fails).
 * Each environment has its own OneSignal app because web push is tied to the site address.
 * `ONESIGNAL_API_URL` only exists so tests can point at a fake server; it is ignored in production.
 */
export function pushConfig(): { appId: string; restKey: string; apiUrl: string } | null {
  const appId = process.env.ONESIGNAL_APP_ID?.trim();
  const restKey = process.env.ONESIGNAL_REST_API_KEY?.trim();
  if (!appId || !restKey) return null;
  if (!UUID.test(appId)) {
    console.error('[push] ONESIGNAL_APP_ID is not a valid App ID (it looks like xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx); push is off');
    return null;
  }
  const override = isProduction() ? undefined : process.env.ONESIGNAL_API_URL?.trim();
  return { appId, restKey, apiUrl: (override || 'https://api.onesignal.com').replace(/\/$/, '') };
}

/** Public base URL used in emails and links. */
export function appUrl(): string {
  const explicit = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (isProduction() && explicit) return explicit.replace(/\/$/, '');
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return (explicit || 'http://localhost:3000').replace(/\/$/, '');
}
