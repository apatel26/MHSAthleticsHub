import { NextResponse } from 'next/server';
import { z } from 'zod';
import { api, readJson } from '@/lib/http';
import { deviceCookieValue, getTv, pairWithPin, tvCookieName, tvCookieOptions } from '@/lib/tv';
import { notifyEnabled, notifyTv } from '@/lib/notify';

const schema = z.object({ pin: z.string().trim().min(1).max(20) }).strict();

// A TV enters its one-time PIN. On success it receives a long-lived device cookie and never needs to sign in again.
export const POST = api({ auth: 'public' }, async ({ req, ip }) => {
  const { pin } = await readJson(req, schema);
  const { tvId, token } = await pairWithPin(pin, ip);
  if (notifyEnabled()) {
    const tv = await getTv(tvId).catch(() => null); // never let a notification problem stop a TV from pairing
    if (tv) notifyTv('connected', tv.name, null);
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(tvCookieName(), deviceCookieValue(tvId, token), tvCookieOptions());
  return res;
});
