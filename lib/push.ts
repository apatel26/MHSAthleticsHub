import 'server-only';
import { after } from 'next/server';
import { appUrl, pushConfig } from '@/lib/env';
import { listActiveUserIds } from '@/lib/users';
import {
  copiedDayMessage,
  morningMessage,
  workoutChangeMessage,
  type PushMessage,
  type WorkoutChange,
  type WorkoutLike,
} from '@/lib/push-messages';

/**
 * Push notifications through OneSignal. Phones are found by OneSignal "external id" = our user id, which the
 * browser sets after sign-in, so nothing about devices is stored in our database.
 *
 * Everything here is best effort: a failed notification must never fail a save or the morning job, and when
 * OneSignal is not configured every function quietly does nothing.
 */
export type PushStatus = 'sent' | 'no_device' | 'no_recipients' | 'not_configured' | 'failed';

const CHUNK = 1000; // OneSignal accepts up to 2,000 ids per request
const TIMEOUT_MS = 8000;

/** Reads OneSignal's answer. A 2xx with an empty id means nobody was subscribed. */
export function interpret(status: number, body: unknown): 'sent' | 'no_device' | 'failed' {
  const b = (body && typeof body === 'object' ? body : {}) as { id?: unknown; errors?: unknown };
  if (status >= 200 && status < 300) return typeof b.id === 'string' && b.id ? 'sent' : 'no_device';
  const errors = JSON.stringify(b.errors ?? '').toLowerCase();
  if (status === 400 && (errors.includes('not subscribed') || errors.includes('invalid_aliases') || errors.includes('no subscribers'))) {
    return 'no_device';
  }
  return 'failed';
}

async function sendChunk(cfg: NonNullable<ReturnType<typeof pushConfig>>, ids: string[], msg: PushMessage): Promise<'sent' | 'no_device' | 'failed'> {
  const base = appUrl();
  try {
    const res = await fetch(`${cfg.apiUrl}/notifications`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Key ${cfg.restKey}` },
      body: JSON.stringify({
        app_id: cfg.appId,
        target_channel: 'push',
        include_aliases: { external_id: ids },
        headings: { en: msg.title },
        contents: { en: msg.body },
        url: `${base}${msg.path}`,
        chrome_web_icon: `${base}/icon-192.png`,
        firefox_icon: `${base}/icon-192.png`,
        ...(msg.topic ? { web_push_topic: msg.topic.slice(0, 64) } : {}),
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: 'no-store',
    });
    const body: unknown = await res.json().catch(() => ({}));
    const result = interpret(res.status, body);
    if (result === 'failed') {
      // Log what OneSignal said (never the key) so a wrong App ID or REST key is easy to spot in the Vercel logs.
      console.error('[push] OneSignal rejected the request:', res.status, JSON.stringify((body as { errors?: unknown }).errors ?? '').slice(0, 300));
    }
    return result;
  } catch (e) {
    console.error('[push] could not reach OneSignal:', e instanceof Error ? e.message : 'unknown error');
    return 'failed';
  }
}

/** Send one notification to these people's devices. Never throws. */
export async function sendPush(userIds: string[], msg: PushMessage): Promise<PushStatus> {
  const cfg = pushConfig();
  if (!cfg) return 'not_configured';
  const ids = [...new Set(userIds)].filter(Boolean);
  if (ids.length === 0) return 'no_recipients';
  const results: Array<'sent' | 'no_device' | 'failed'> = [];
  for (let i = 0; i < ids.length; i += CHUNK) results.push(await sendChunk(cfg, ids.slice(i, i + CHUNK), msg));
  if (results.includes('sent')) return 'sent';
  return results.includes('failed') ? 'failed' : 'no_device';
}

/** Runs after the response has gone out (so saving stays fast). Outside a request it just runs. */
function later(task: () => Promise<unknown>): void {
  const run = async () => {
    try {
      await task();
    } catch (e) {
      console.error('[push] background send failed:', e instanceof Error ? e.message : 'unknown error');
    }
  };
  try {
    after(run);
  } catch {
    void run();
  }
}

/** Everyone who can sign in, except the person who just made the change (they already know). */
async function everyoneBut(actorId: string | null): Promise<string[]> {
  return (await listActiveUserIds()).filter(id => id !== actorId);
}

/**
 * Reads a workout as it was before a change, so we can tell what to announce. Skipped (null) when push is off,
 * and a failed read never blocks the save it belongs to.
 */
export async function pushSnapshot<T>(read: () => Promise<T | null>): Promise<T | null> {
  if (!pushConfig()) return null;
  try {
    return await read();
  } catch (e) {
    console.error('[push] could not read the workout before the change:', e instanceof Error ? e.message : 'unknown error');
    return null;
  }
}

/** A workout for today or tomorrow was added, changed or removed. */
export function notifyWorkout(change: WorkoutChange, workout: WorkoutLike, actorId: string | null): void {
  if (!pushConfig()) return;
  const msg = workoutChangeMessage(change, workout);
  if (!msg) return;
  later(async () => sendPush(await everyoneBut(actorId), msg));
}

/** A whole day of workouts was copied onto today or tomorrow: one notification, not one per team. */
export function notifyCopiedDay(date: string, workouts: Array<{ team: string }>, actorId: string | null): void {
  if (!pushConfig()) return;
  const msg = copiedDayMessage(date, workouts.map(w => w.team));
  if (!msg) return;
  later(async () => sendPush(await everyoneBut(actorId), msg));
}

/** The morning notification listing today's workouts. Awaited by the cron job so its result can be reported. */
export async function sendMorningPush(date: string, teams: string[]): Promise<PushStatus> {
  if (!pushConfig()) return 'not_configured';
  try {
    return await sendPush(await listActiveUserIds(), morningMessage(date, teams));
  } catch (e) {
    console.error('[push] morning notification failed:', e instanceof Error ? e.message : 'unknown error');
    return 'failed';
  }
}
