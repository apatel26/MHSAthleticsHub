'use client';
import { BUILD_HEADER } from '@/lib/build-id';

// Every answer from the server says which version of the app produced it. The newest one seen is remembered here, so a screen
// that has been open for days (a TV) can tell that a release has happened (see components/useAutoUpdate.ts).
let newestBuild: string | null = null;
const buildListeners = new Set<() => void>();
export const subscribeBuild = (listener: () => void) => {
  buildListeners.add(listener);
  return () => void buildListeners.delete(listener);
};
export const getNewestBuild = () => newestBuild;
function noteBuild(res: Response) {
  const id = res.headers.get(BUILD_HEADER);
  if (id && id !== newestBuild) {
    newestBuild = id;
    buildListeners.forEach(l => l());
  }
}

export class ApiClientError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

/** Small fetch wrapper: JSON in/out, cookies included, and errors that carry the server's readable message. */
export async function apiFetch<T = unknown>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: init.method ?? (init.body !== undefined ? 'POST' : 'GET'),
      credentials: 'same-origin',
      cache: 'no-store',
      headers: init.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    throw new ApiClientError(0, 'Cannot reach the server. Check the connection and try again.');
  }
  noteBuild(res);
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    /* empty or non-JSON body */
  }
  if (!res.ok) {
    const body = (data ?? {}) as { error?: string; code?: string };
    throw new ApiClientError(res.status, body.error ?? 'Something went wrong. Please try again.', body.code);
  }
  return data as T;
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : 'Something went wrong. Please try again.';
}

/** crypto.randomUUID needs Chrome 92+, so ids are generated without it (older Chromebooks). */
export function uid(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}
