'use client';
import { useEffect, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { apiFetch, errorMessage } from '@/components/api';
import { Volume2 } from 'lucide-react';
import { playTest } from '@/components/audio';
import { Modal, Spinner } from '@/components/ui';
import { DEFAULT_TV_SETTINGS, type TvSettings } from '@/lib/tv-settings';

interface Quote {
  id: string;
  kind: 'quote' | 'message';
  text: string;
  author: string;
  active: boolean;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-line bg-bg p-4">
      <h3 className="mb-3 text-sm font-bold uppercase tracking-widest text-ink-3">{title}</h3>
      <div className="grid gap-3 sm:grid-cols-2">{children}</div>
    </section>
  );
}

function Toggle({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-2 text-sm">
      <input type="checkbox" className="mt-1" checked={checked} onChange={e => onChange(e.target.checked)} />
      <span>
        {label}
        {hint ? <span className="block text-xs text-ink-3">{hint}</span> : null}
      </span>
    </label>
  );
}

function Pick<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <label className="block text-sm">
      <span className="label">{label}</span>
      <select
        className="input"
        value={String(value)}
        onChange={e => {
          const raw = e.target.value;
          const match = options.find(o => String(o[0]) === raw);
          if (match) onChange(match[0]);
        }}
      >
        {options.map(([v, text]) => (
          <option key={String(v)} value={String(v)}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

function Range({ label, value, min, max, step = 1, unit = '', onChange }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void }) {
  return (
    <label className="block text-sm">
      <span className="label">
        {label}: {value}
        {unit}
      </span>
      <input type="range" className="w-full" min={min} max={max} step={step} value={value} onChange={e => onChange(Number(e.target.value))} />
    </label>
  );
}

function ColorPick({ label, value, onChange }: { label: string; value: string | null; onChange: (v: string | null) => void }) {
  return (
    <div className="text-sm">
      <span className="label">{label}</span>
      <div className="flex items-center gap-2">
        <input type="color" value={value ?? '#c5b358'} onChange={e => onChange(e.target.value)} className="h-9 w-12 cursor-pointer rounded border border-line-2 bg-transparent" aria-label={label} />
        <span className="text-xs text-ink-3">{value ?? 'Default'}</span>
        {value ? (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange(null)}>
            Use default
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function TvSettingsModal({ tv, onClose }: { tv: { id: string; name: string } | null; onClose: () => void }) {
  const [s, setS] = useState<TvSettings | null>(null);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [saving, setSaving] = useState(false);
  const tvId = tv?.id;

  useEffect(() => {
    if (!tvId) return;
    let stop = false;
    Promise.all([apiFetch<{ settings: TvSettings }>(`/api/tvs/${tvId}/settings`), apiFetch<{ messages: Quote[] }>('/api/messages')])
      .then(([a, b]) => {
        if (stop) return;
        setS(a.settings);
        setQuotes(b.messages);
      })
      .catch(e => {
        if (!stop) {
          toast.error(errorMessage(e));
          onClose();
        }
      });
    return () => {
      stop = true;
    };
    // onClose is intentionally not a dependency: it changes every render and must not reload the form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tvId]);

  const edit = (fn: (d: TvSettings) => void) =>
    setS(prev => {
      if (!prev) return prev;
      const copy = JSON.parse(JSON.stringify(prev)) as TvSettings;
      fn(copy);
      return copy;
    });

  async function save() {
    if (!s || !tvId || saving) return;
    setSaving(true);
    try {
      // A blank side name falls back to the default only now, so the box never fights the person typing in it.
      const body: TvSettings = { ...s, sideNames: { left: s.sideNames.left.trim() || 'Left side', right: s.sideNames.right.trim() || 'Right side' } };
      await apiFetch(`/api/tvs/${tvId}/settings`, { method: 'PUT', body });
      toast.success('TV settings saved. The screen updates within a couple of seconds.');
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={tv !== null} title={`Customize ${tv?.name ?? 'TV'}`} onClose={() => !saving && onClose()} wide>
      {!s ? (
        <div className="flex items-center justify-center gap-3 p-10 text-ink-2">
          <Spinner /> Loading settings…
        </div>
      ) : (
        <div className="space-y-4">
          <Section title="Which side does this TV face?">
            <Pick label="Show exercises for" value={s.side} options={[['both', 'Both sides (side by side)'], ['left', 'Left side only'], ['right', 'Right side only']]} onChange={v => edit(d => void (d.side = v))} />
            <div className="grid grid-cols-2 gap-2">
              <label className="block text-sm">
                <span className="label">Left side name</span>
                <input className="input" maxLength={24} placeholder="Left side" value={s.sideNames.left} onChange={e => edit(d => void (d.sideNames.left = e.target.value))} />
              </label>
              <label className="block text-sm">
                <span className="label">Right side name</span>
                <input className="input" maxLength={24} placeholder="Right side" value={s.sideNames.right} onChange={e => edit(d => void (d.sideNames.right = e.target.value))} />
              </label>
            </div>
          </Section>

          <Section title="Layout and size">
            <Pick label="Layout" value={s.layout} options={[['split', 'Timer and exercises'], ['timer', 'Timer only'], ['exercise', 'Exercises first, smaller timer']]} onChange={v => edit(d => void (d.layout = v))} />
            <Pick label="Text size" value={s.textScale} options={[['small', 'Small'], ['normal', 'Normal'], ['large', 'Large'], ['xlarge', 'Extra large']]} onChange={v => edit(d => void (d.textScale = v))} />
            <Pick label="Background" value={s.background} options={[['phase', 'Soft color glow'], ['black', 'Plain black']]} onChange={v => edit(d => void (d.background = v))} />
          </Section>

          <Section title="Colors">
            <ColorPick label="Accent color" value={s.accent} onChange={v => edit(d => void (d.accent = v))} />
            <ColorPick label="Work color" value={s.colors.work} onChange={v => edit(d => void (d.colors.work = v))} />
            <ColorPick label="Rest color" value={s.colors.rest} onChange={v => edit(d => void (d.colors.rest = v))} />
            <ColorPick label="Get ready color" value={s.colors.prep} onChange={v => edit(d => void (d.colors.prep = v))} />
          </Section>

          <Section title="Show on the timer screen">
            <Toggle label="Team name" checked={s.show.team} onChange={v => edit(d => void (d.show.team = v))} />
            <Toggle label="Workout title" checked={s.show.title} onChange={v => edit(d => void (d.show.title = v))} />
            <Toggle label="Set and round counters" checked={s.show.rounds} onChange={v => edit(d => void (d.show.rounds = v))} />
            <Toggle label="Progress bar" checked={s.show.progress} onChange={v => edit(d => void (d.show.progress = v))} />
            <Toggle label="Notes for athletes" checked={s.show.notes} onChange={v => edit(d => void (d.show.notes = v))} />
            <Toggle label="Up next" checked={s.show.next} onChange={v => edit(d => void (d.show.next = v))} />
            <Toggle label="Block count and time left" checked={s.show.blockCount} onChange={v => edit(d => void (d.show.blockCount = v))} />
            <Toggle label="Small clock" checked={s.show.clock} onChange={v => edit(d => void (d.show.clock = v))} />
          </Section>

          <Section title="Last seconds">
            <Pick label="Turn the timer red for the last" value={s.urgent.seconds} options={[[0, 'Never'], [3, '3 seconds'], [5, '5 seconds'], [10, '10 seconds']]} onChange={v => edit(d => void (d.urgent.seconds = v))} />
            <Toggle label="Pulse while red" checked={s.urgent.pulse} onChange={v => edit(d => void (d.urgent.pulse = v))} />
          </Section>

          <Section title="Next block preview">
            <Toggle
              label="Show what's next before a block ends"
              checked={s.nextPreview.enabled}
              onChange={v => edit(d => void (d.nextPreview.enabled = v))}
              hint="The exercises slide up and shrink, a divider appears, and the next block's exercises and reps show underneath."
            />
            <Range label="Start showing it" value={s.nextPreview.seconds} min={5} max={60} step={5} unit="s before the end" onChange={v => edit(d => void (d.nextPreview.seconds = v))} />
          </Section>

          <Section title="When a workout finishes">
            <Range label="Keep 'Workout complete' on screen for" value={s.complete.seconds} min={5} max={120} step={5} unit="s" onChange={v => edit(d => void (d.complete.seconds = v))} />
            <p className="self-end text-xs text-ink-3">Then the TV goes back to its idle screen.</p>
          </Section>

          <Section title="Sound">
            <Toggle label="Sound on" checked={s.sound.enabled} onChange={v => edit(d => void (d.sound.enabled = v))} />
            <div className="sm:col-span-2">
              <Range label="Volume" value={s.sound.volume} min={0} max={100} step={5} unit="%" onChange={v => edit(d => void (d.sound.volume = v))} />
              <div className="mt-2 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={async () => {
                    if (!(await playTest(s.sound.volume / 100))) toast.error('Your browser blocked sound. Click anywhere on the page, then try again.');
                  }}
                >
                  <Volume2 size={14} /> Test sound
                </button>
                <span className="text-xs text-ink-3">Plays on this device. 100% is the loudest the speakers can go, so also turn up the TV&apos;s own volume.</span>
              </div>
            </div>
            <Toggle label="Double beep at 10 seconds" checked={s.sound.tenSecond} onChange={v => edit(d => void (d.sound.tenSecond = v))} />
            <Toggle label="Tick on the last 5 seconds" checked={s.sound.countdown} onChange={v => edit(d => void (d.sound.countdown = v))} />
            <Toggle label="Tone at the end of each block" checked={s.sound.endTone} onChange={v => edit(d => void (d.sound.endTone = v))} />
          </Section>

          <Section title="Idle screen (when no workout is running)">
            <Toggle label="Show the clock" checked={s.idle.showClock} onChange={v => edit(d => void (d.idle.showClock = v))} />
            <Toggle label="24-hour clock" checked={s.idle.clock24h} onChange={v => edit(d => void (d.idle.clock24h = v))} />
            <Toggle label="Show the date" checked={s.idle.showDate} onChange={v => edit(d => void (d.idle.showDate = v))} />
            <Toggle label="Show the logo" checked={s.idle.showLogo} onChange={v => edit(d => void (d.idle.showLogo = v))} />
            <Toggle label="Show today's workouts" checked={s.idle.showSessions} onChange={v => edit(d => void (d.idle.showSessions = v))} />
            <Toggle label="Show a countdown to the next workout" checked={s.idle.showCountdown} onChange={v => edit(d => void (d.idle.showCountdown = v))} hint="Only for workouts that have a start time." />
            <Toggle label="Show quotes and messages" checked={s.idle.showQuotes} onChange={v => edit(d => void (d.idle.showQuotes = v))} hint="Only ones you add on the Quotes page are ever shown." />
            {s.idle.showQuotes ? (
              <>
                <Range label="Change quote every" value={s.idle.quoteSeconds} min={4} max={60} unit="s" onChange={v => edit(d => void (d.idle.quoteSeconds = v))} />
                <div className="sm:col-span-2">
                  <span className="label">Quotes on this TV</span>
                  {quotes.length === 0 ? (
                    <p className="text-sm text-ink-3">No quotes or messages added yet, so nothing shows. Add some on the Quotes page.</p>
                  ) : (
                    <>
                      <p className="mb-2 text-xs text-ink-3">Every quote you add shows here on its own. Untick one to hide it on this TV only.</p>
                      <ul className="max-h-48 space-y-1 overflow-y-auto rounded-lg border border-line p-2">
                        {quotes.map(q => (
                          <li key={q.id}>
                            <label className="flex cursor-pointer items-start gap-2 text-sm">
                              <input
                                type="checkbox"
                                className="mt-1"
                                checked={!s.idle.hiddenQuoteIds.includes(q.id)}
                                onChange={e => edit(d => void (d.idle.hiddenQuoteIds = e.target.checked ? d.idle.hiddenQuoteIds.filter(x => x !== q.id) : [...d.idle.hiddenQuoteIds, q.id]))}
                              />
                              <span className={q.active ? '' : 'opacity-50'}>
                                {q.kind === 'quote' ? `“${q.text}”` : q.text}
                                {q.author ? ` — ${q.author}` : ''}
                                {q.active ? '' : ' (turned off on the Quotes page)'}
                              </span>
                            </label>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </div>
              </>
            ) : null}
          </Section>

          <Section title="Controls on this TV">
            <Toggle label="Allow control from the TV itself" checked={s.controls.allowOnTv} onChange={v => edit(d => void (d.controls.allowOnTv = v))} hint="Off: the TV only displays; phones control it." />
            <Pick label="Hide the control bar after" value={s.controls.hideAfterSeconds} options={[[3, '3 seconds'], [6, '6 seconds'], [10, '10 seconds'], [20, '20 seconds'], [60, '1 minute']]} onChange={v => edit(d => void (d.controls.hideAfterSeconds = v))} />
            <Toggle
              label="Show the big Full screen button"
              checked={s.controls.showFullscreenButton}
              onChange={v => edit(d => void (d.controls.showFullscreenButton = v))}
              hint="Recommended: it disappears once the TV is full screen."
            />
            <Toggle label="Keep the screen awake" checked={s.keepAwake} onChange={v => edit(d => void (d.keepAwake = v))} />
          </Section>

          <div className="flex flex-wrap justify-between gap-2 border-t border-line pt-4">
            <button type="button" className="btn btn-ghost" onClick={() => setS(DEFAULT_TV_SETTINGS)} disabled={saving}>
              Reset to defaults
            </button>
            <div className="flex gap-2">
              <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>
                Cancel
              </button>
              <button className="btn btn-primary" onClick={save} disabled={saving}>
                {saving ? <Spinner /> : null} Save settings
              </button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
