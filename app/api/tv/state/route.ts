import { NextResponse } from 'next/server';
import { api, ApiError } from '@/lib/http';
import { authenticateDevice, getTvSettings, heartbeat, readState, rowInfo, tvCookieName, tvCookieOptions } from '@/lib/tv';

// Polled about once a second by the TV. Doubles as the heartbeat that shows the TV as Online.
export const GET = api({ auth: 'public' }, async ({ req }) => {
  const cookie = req.cookies.get(tvCookieName())?.value;
  const row = await authenticateDevice(cookie);
  if (!row) throw new ApiError(401, 'This screen is not paired', 'NOT_PAIRED');
  const refreshed = await heartbeat(row);
  const res = NextResponse.json({ serverNow: Date.now(), tv: rowInfo(row), state: readState(row), settings: getTvSettings(row) });
  // Re-issue the cookie on each heartbeat so its 400-day browser lifetime keeps sliding forward.
  if (refreshed && cookie) res.cookies.set(tvCookieName(), cookie, tvCookieOptions());
  return res;
});
