import 'server-only';
import { listForDate, summarize, type SessionSummary } from '@/lib/team-sessions';
import { listMessages } from '@/lib/messages';
import { ymdInTz } from '@/lib/time';

export interface TvInfoPayload {
  serverNow: number;
  today: string;
  sessions: SessionSummary[];
  messages: { id: string; kind: 'quote' | 'message'; text: string; author: string }[];
}

/** What a TV (or a phone remote) needs besides live timer state: today's sessions and the rotating messages. */
export async function buildTvInfo(): Promise<TvInfoPayload> {
  const today = ymdInTz();
  const [sessions, messages] = await Promise.all([listForDate(today), listMessages(true)]);
  return {
    serverNow: Date.now(),
    today,
    // The TV never needs to know which coach is in which group, so that part is left out.
    sessions: sessions.map(s => ({ ...summarize(s), groups: [] })),
    messages: messages.map(m => ({ id: m.id, kind: m.kind, text: m.text, author: m.author })),
  };
}
