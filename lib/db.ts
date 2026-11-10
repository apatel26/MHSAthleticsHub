import 'server-only';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { dbConfig } from '@/lib/env';

let client: SupabaseClient | null = null;

/** Server-only Supabase client using the secret (service role) key. RLS has no policies, so only this works. */
export function db(): SupabaseClient {
  if (!client) {
    const { url, key } = dbConfig();
    client = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      // Next.js caches fetch() by default, even inside libraries. Live data must never be cached.
      global: { fetch: (input, init) => fetch(input, { ...init, cache: 'no-store' }) },
    });
  }
  return client;
}

/** Throw a generic error (details are logged server-side only, never sent to the browser). */
export function must<T>(res: { data: T | null; error: { message: string } | null }, what: string): T {
  if (res.error) {
    console.error(`[db] ${what}:`, res.error.message);
    throw new Error(`Database error: ${what}`);
  }
  return res.data as T;
}
