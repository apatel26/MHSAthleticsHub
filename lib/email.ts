import 'server-only';
import { Resend } from 'resend';
import { appUrl } from '@/lib/env';
import { formatTime, formatYmdLong } from '@/lib/time';
import { formatTotal } from '@/lib/timer/engine';
import type { SessionSummary } from '@/lib/team-sessions';

let client: Resend | null = null;
function resend(): Resend {
  if (!client) {
    const key = process.env.RESEND_API_KEY?.trim();
    if (!key) throw new Error('Missing required environment variable: RESEND_API_KEY');
    client = new Resend(key);
  }
  return client;
}

function from(): string {
  return process.env.RESEND_FROM?.trim() || 'MHS Athletics Hub <athletics@meridianmediadepartment.com>';
}

export const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export interface MailResult {
  ok: boolean;
  error?: string;
}

/** Never throws: callers decide what to do when email fails (the app keeps working without it). */
export async function sendMail(msg: { to: string | string[]; subject: string; html: string; text: string }): Promise<MailResult> {
  try {
    const { error } = await resend().emails.send({ from: from(), to: msg.to, subject: msg.subject, html: msg.html, text: msg.text });
    if (error) {
      console.error('[email] send failed:', error.message);
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (e) {
    console.error('[email] send failed:', e instanceof Error ? e.message : e);
    return { ok: false, error: 'Email could not be sent' };
  }
}

/** Sends many individual emails in as few API calls as possible (Resend allows 100 per batch). Never throws. */
export async function sendBatchMail(msgs: { to: string; subject: string; html: string; text: string }[]): Promise<MailResult> {
  try {
    for (let i = 0; i < msgs.length; i += 100) {
      const chunk = msgs.slice(i, i + 100).map(m => ({ from: from(), to: m.to, subject: m.subject, html: m.html, text: m.text }));
      const { error } = await resend().batch.send(chunk);
      if (error) {
        console.error('[email] batch failed:', error.message);
        return { ok: false, error: error.message };
      }
    }
    return { ok: true };
  } catch (e) {
    console.error('[email] batch failed:', e instanceof Error ? e.message : e);
    return { ok: false, error: 'Email could not be sent' };
  }
}

const GOLD = '#C5B358';

function layout(heading: string, inner: string, footer = 'MHS Athletics Hub'): string {
  return `<!doctype html><html><body style="margin:0;background:#0a0a0a;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#f5f5f5;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0a0a0a;padding:24px 12px;"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#141414;border:1px solid #2a2a2a;border-radius:14px;overflow:hidden;">
<tr><td style="padding:20px 28px;border-bottom:3px solid ${GOLD};"><span style="color:${GOLD};font-weight:700;letter-spacing:.08em;font-size:13px;">MHS ATHLETICS HUB</span></td></tr>
<tr><td style="padding:28px;"><h1 style="margin:0 0 16px;font-size:22px;color:#f5f5f5;">${esc(heading)}</h1>${inner}</td></tr>
<tr><td style="padding:16px 28px;border-top:1px solid #2a2a2a;color:#8a8266;font-size:12px;">${esc(footer)}</td></tr>
</table></td></tr></table></body></html>`;
}

const p = (s: string) => `<p style="margin:0 0 14px;line-height:1.55;color:#d6d0b8;font-size:15px;">${s}</p>`;
const button = (href: string, label: string) =>
  `<p style="margin:22px 0;"><a href="${esc(href)}" style="background:${GOLD};color:#0a0a0a;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:8px;display:inline-block;">${esc(label)}</a></p>`;
const credBox = (rows: [string, string][]) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:16px 0;background:#0a0a0a;border:1px solid #2a2a2a;border-radius:10px;width:100%;">${rows
    .map(([k, v]) => `<tr><td style="padding:10px 16px;color:#8a8266;font-size:13px;width:38%;">${esc(k)}</td><td style="padding:10px 16px;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:16px;color:#f5f5f5;">${esc(v)}</td></tr>`)
    .join('')}</table>`;

export function loginEmail(opts: { name: string; username: string; password: string; mustChange: boolean; reset: boolean }) {
  const url = `${appUrl()}/login`;
  const subject = opts.reset ? 'Your MHS Athletics Hub password was reset' : 'Your MHS Athletics Hub login';
  const intro = opts.reset
    ? opts.mustChange
      ? 'An administrator reset your password. Use the temporary password below; you will choose a new one when you sign in.'
      : 'An administrator reset your password. Sign in with the details below.'
    : opts.mustChange
      ? 'An account was created for you. Sign in with the details below; you will choose your own password the first time.'
      : 'An account was created for you. Sign in with the details below.';
  const html = layout(
    opts.reset ? 'Password reset' : `Welcome, ${opts.name.split(' ')[0] || opts.name}`,
    p(esc(intro)) + credBox([['Username', opts.username], [opts.mustChange ? 'Temporary password' : 'Password', opts.password]]) + button(url, 'Sign in') +
      p('For your security, delete this email after you have changed your password. If you did not expect it, tell an administrator.'),
  );
  const text = `${intro}\n\nUsername: ${opts.username}\n${opts.mustChange ? 'Temporary password' : 'Password'}: ${opts.password}\n\nSign in: ${url}\n\nDelete this email after you have changed your password.`;
  return { subject, html, text };
}

/** True when a Resend key is set. Without one every email is skipped quietly (the app keeps working). */
export const emailEnabled = (): boolean => !!process.env.RESEND_API_KEY?.trim();

/** Placeholder addresses (such as the .invalid one the first admin starts with) can never receive mail, so they are skipped. */
export const isRealEmail = (email: string): boolean => /@[^@\s]+\.[a-z]{2,}$/i.test(email) && !/\.invalid$/i.test(email);

/**
 * The email version of a notification: the same words as the push message, a button to open the Hub, and a line saying
 * which Settings option turns it off. `settingLabel` is the name of that option.
 */
export function noticeEmail(opts: { name: string; title: string; body: string; path: string; settingLabel: string; cta?: string }) {
  const url = `${appUrl()}${opts.path}`;
  const first = opts.name.split(' ')[0] || opts.name;
  const cta = opts.cta ?? 'Open the Hub';
  const html = layout(
    opts.title,
    p(`Hi ${esc(first)},`) + p(esc(opts.body)) + button(url, cta),
    `You get this email because "${opts.settingLabel}" is turned on for email in Settings, Notifications.`,
  );
  const text = `Hi ${first},\n\n${opts.body}\n\n${cta}: ${url}\n\nYou get this email because "${opts.settingLabel}" is turned on for email in Settings > Notifications.`;
  return { subject: opts.title, html, text };
}

export function digestEmail(opts: { name: string; date: string; sessions: SessionSummary[] }) {
  const long = formatYmdLong(opts.date);
  const subject = `Today's workouts: ${long}`;
  const url = `${appUrl()}/dashboard`;
  const blocks = opts.sessions
    .map(s => {
      const when = s.startTime ? formatTime(s.startTime) : 'Time TBD';
      const items = s.exercises.length
        ? `<ul style="margin:8px 0 0;padding-left:18px;color:#d6d0b8;font-size:15px;line-height:1.6;">${s.exercises
            .map(e => `<li>${esc(e.exercise)}${e.reps ? ` <span style="color:${GOLD};">${esc(e.reps)}</span>` : ''}${e.side === 'both' ? '' : ` <span style="color:#8a8266;">(${e.side === 'left' ? 'Left side' : 'Right side'})</span>`}</li>`)
            .join('')}</ul>`
        : '';
      const notes = s.notes ? `<div style="margin-top:8px;color:#a89f7a;font-size:14px;white-space:pre-wrap;">${esc(s.notes)}</div>` : '';
      const len = s.totalSeconds ? ` &middot; ${esc(formatTotal(s.totalSeconds))}${s.hasUntimed ? '+' : ''}` : '';
      return `<div style="margin:0 0 14px;padding:16px;background:#0a0a0a;border:1px solid #2a2a2a;border-radius:10px;">
<div style="color:${GOLD};font-size:12px;letter-spacing:.06em;text-transform:uppercase;">${esc(when)}${len}</div>
<div style="font-size:18px;font-weight:700;margin-top:4px;">${esc(s.team)}</div>
<div style="color:#d6d0b8;margin-top:2px;">${esc(s.title)}</div>${items}${notes}</div>`;
    })
    .join('');
  const html = layout(`Workouts for ${long}`, p(`Good morning ${esc(opts.name.split(' ')[0] || opts.name)}. Here is what is scheduled today.`) + blocks + button(url, 'Open the Hub'), 'You receive this daily email because it is turned on in your settings.');
  const text =
    `Workouts for ${long}\n\n` +
    opts.sessions
      .map(s => `${s.startTime ? formatTime(s.startTime) : 'Time TBD'} - ${s.team}: ${s.title}\n${s.exercises.map(e => `  - ${e.exercise}${e.reps ? ` (${e.reps})` : ''}${e.side === 'both' ? '' : e.side === 'left' ? ' [Left side]' : ' [Right side]'}`).join('\n')}${s.notes ? `\n  Notes: ${s.notes}` : ''}`)
      .join('\n\n') +
    `\n\nOpen the Hub: ${url}`;
  return { subject, html, text };
}
