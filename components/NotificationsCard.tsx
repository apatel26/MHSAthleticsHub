'use client';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Bell, Send } from 'lucide-react';
import { apiFetch, errorMessage } from '@/components/api';
import { Spinner } from '@/components/ui';
import { EVENTS, EVENT_SECTIONS, presetPrefs, type Channel, type EventKey, type Preset, type ResolvedPrefs, type Scope } from '@/lib/notify-prefs';

function Switch({ on, onChange, label, testId }: { on: boolean; onChange: (v: boolean) => void; label: string; testId: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      data-testid={testId}
      onClick={() => onChange(!on)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition ${on ? 'bg-accent' : 'bg-bg-3'}`}
    >
      <i className={`absolute top-0.5 block h-5 w-5 rounded-full bg-white transition-all ${on ? 'left-[1.4rem]' : 'left-0.5'}`} />
    </button>
  );
}

const PRESETS: Array<{ id: Preset; label: string; hint: string }> = [
  { id: 'everything', label: 'Everything', hint: 'Every message, by push and by email' },
  { id: 'essentials', label: 'Just the essentials', hint: 'Morning schedule, group alerts and security notices' },
  { id: 'nothing', label: 'Nothing', hint: 'Turn every message off' },
];

const SCOPES: Array<{ id: Scope; title: string; hint: string }> = [
  { id: 'all', title: 'All workouts', hint: "Hear about every team's workout." },
  { id: 'mine', title: "Only workouts I'm in charge of", hint: 'Hear about a workout only if you are in one of its groups. Coaches are added to groups with Coaches on Site on the Schedule page.' },
];

/**
 * Settings → Notifications. Every kind of message can be turned on or off separately for push (this phone or computer)
 * and for email. Changes save as soon as you make them.
 */
export function NotificationsCard({ initial, emailReady, email }: { initial: ResolvedPrefs; emailReady: boolean; email: string }) {
  const [prefs, setPrefs] = useState(initial);
  const [status, setStatus] = useState<'saved' | 'saving' | 'error'>('saved');
  const [testing, setTesting] = useState(false);
  const chain = useRef<Promise<unknown>>(Promise.resolve()); // saves go one after another, so the last choice always wins
  const version = useRef(0);

  function change(next: ResolvedPrefs) {
    setPrefs(next);
    setStatus('saving');
    const mine = ++version.current;
    const body = { scope: next.scope, events: Object.fromEntries(EVENTS.map(e => [e.key, { push: next.events[e.key].push, email: next.events[e.key].email }])) };
    chain.current = chain.current.then(async () => {
      try {
        await apiFetch('/api/me/notifications', { method: 'PUT', body });
        if (mine === version.current) setStatus('saved');
      } catch (err) {
        toast.error(errorMessage(err));
        if (mine === version.current) setStatus('error');
      }
    });
  }

  const setChannel = (key: EventKey, channel: Channel, value: boolean) =>
    change({ ...prefs, events: { ...prefs.events, [key]: { ...prefs.events[key], [channel]: value } } });

  async function testEmail() {
    if (testing) return;
    setTesting(true);
    try {
      await apiFetch('/api/me/test-email', { method: 'POST' });
      toast.success(`Test email sent to ${email}. Check your inbox, and your spam folder if it does not arrive.`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setTesting(false);
    }
  }

  return (
    <section className="card p-5 lg:col-span-2" data-testid="notifications-card">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <Bell size={18} className="text-accent" /> What you get notified about
        </h2>
        <span className="text-xs font-semibold text-ink-3" role="status" data-testid="notify-status">
          {status === 'saving' ? 'Saving…' : status === 'error' ? 'Could not save. Try again.' : 'Saved'}
        </span>
      </div>
      <p className="mb-4 text-sm text-ink-2">
        Choose, for each kind of message, whether you want it as a <strong className="text-ink">push</strong> notification (on the phones and computers where you turned notifications on above), as an{' '}
        <strong className="text-ink">email</strong>, both, or neither.
      </p>

      <div className="mb-5 flex flex-wrap gap-2" role="group" aria-label="Quick choices">
        {PRESETS.map(p => (
          <button key={p.id} type="button" className="btn btn-ghost btn-sm" title={p.hint} data-testid={`preset-${p.id}`} onClick={() => change(presetPrefs(p.id, prefs.scope))}>
            {p.label}
          </button>
        ))}
      </div>

      <div className="mb-6">
        <h3 className="mb-2 text-sm font-bold uppercase tracking-widest text-ink-3">Which workouts</h3>
        <div role="radiogroup" aria-label="Which workouts you hear about" className="grid gap-2 sm:grid-cols-2">
          {SCOPES.map(s => (
            <button
              key={s.id}
              type="button"
              role="radio"
              aria-checked={prefs.scope === s.id}
              data-testid={`scope-${s.id}`}
              onClick={() => prefs.scope !== s.id && change({ ...prefs, scope: s.id })}
              className={`rounded-xl border p-3 text-left transition ${prefs.scope === s.id ? 'border-accent bg-accent-sub' : 'border-line hover:bg-bg-3'}`}
            >
              <span className="block font-semibold">{s.title}</span>
              <span className="mt-0.5 block text-xs text-ink-3">{s.hint}</span>
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs text-ink-3">This applies to the workout messages and the morning schedule. Messages about you (like being put in a group) always reach you.</p>
      </div>

      <div className="space-y-6">
        {EVENT_SECTIONS.map(section => (
          <div key={section}>
            <h3 className="mb-1 text-sm font-bold uppercase tracking-widest text-ink-3">{section}</h3>
            <ul className="divide-y divide-line">
              {EVENTS.filter(e => e.section === section).map(e => (
                <li key={e.key} className="flex items-start justify-between gap-4 py-3" data-testid={`notify-row-${e.key}`}>
                  <div className="min-w-0">
                    <div className="font-semibold">{e.label}</div>
                    <div className="text-xs text-ink-3">{e.hint}</div>
                  </div>
                  <div className="flex shrink-0 items-start gap-3">
                    {(['push', 'email'] as Channel[]).map(ch => (
                      <div key={ch} className="flex w-11 flex-col items-center gap-1">
                        {e.channels.includes(ch) ? (
                          <Switch on={prefs.events[e.key][ch]} onChange={v => setChannel(e.key, ch, v)} label={`${e.label}: ${ch === 'push' ? 'push' : 'email'}`} testId={`notify-${e.key}-${ch}`} />
                        ) : (
                          <span className="flex h-6 items-center text-ink-3" aria-label={`No ${ch} version`} title={`There is no ${ch} version of this message`}>
                            –
                          </span>
                        )}
                        <span className="text-[0.62rem] font-semibold uppercase tracking-wide text-ink-3">{ch === 'push' ? 'Push' : 'Email'}</span>
                      </div>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-line pt-4">
        <button type="button" className="btn btn-ghost" onClick={testEmail} disabled={testing || !emailReady} data-testid="test-email">
          {testing ? <Spinner /> : <Send size={16} />} Send me a test email
        </button>
        <span className="text-xs text-ink-3">
          {emailReady ? `Goes to ${email}.` : 'Email is not set up on this site yet, so no emails can be sent.'}
        </span>
      </div>
    </section>
  );
}
