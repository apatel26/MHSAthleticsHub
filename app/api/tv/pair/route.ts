import { NextResponse } from 'next/server';
import { z } from 'zod';
import { api, readJson } from '@/lib/http';
import { deviceCookieValue, pairWithPin, tvCookieName, tvCookieOptions } from '@/lib/tv';

const schema = z.object({ pin: z.string().trim().min(1).max(20) }).strict();

// A TV enters its one-time PIN. On success it receives a long-lived device cookie and never needs to sign in again.
export const POST = api({ auth: 'public' }, async ({ req, ip }) => {
  const { pin } = await readJson(req, schema);
  const { tvId, token } = await pairWithPin(pin, ip);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(tvCookieName(), deviceCookieValue(tvId, token), tvCookieOptions());
  return res;
});
