'use client';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Activity, Bell, BellOff, Check, Send, Wrench, X } from 'lucide-react';
import { apiFetch, errorMessage } from '@/components/api';
import { Spinner } from '@/components/ui';
import { BLOCKED_HELP, STUCK_HELP, disablePush, enablePush, readDeviceFacts, readPushPhase, repairPush, type PushPhase } from '@/components/push';
import { describeDevice, detectPlatform, diagnose, phoneSteps, type Diagnosis, type KnownDevice } from '@/lib/push-diagnosis';

interface Report {
  diagnosis: Diagnosis;
  known: KnownDevice[] | null;
  /** This browser's own id at the notification service, to mark "this device" in the list. */
  mine: string | null;
}

/** The "Notifications" card on the Settings page: turn push on or off for this device, send yourself a test, and find out why a phone stays silent. */
export function PushCard({ appId, userId }: { appId: string | null; userId: string }) {
  const [phase, setPhase] = useState<PushPhase>('checking');
  const [busy, setBusy] = useState<'on' | 'off' | 'test' | 'check' | 'fix' | null>(null);
  const [problem, setProblem] = useState('');
  const [report, setReport] = useState<Report | null>(null);

  useEffect(() => {
    let alive = true;
    void readPushPhase(appId).then(p => {
      if (alive) setPhase(p);
    });
    return () => {
      alive = false;
    };
  }, [appId]);

  async function turnOn() {
    if (!appId || busy) return;
    setBusy('on');
    setProblem('');
    setReport(null);
    const result = await enablePush(appId, userId);
    if (result.ok) {
      setPhase('on');
      toast.success('Notifications are on for this device');
    } else {
      setProblem(result.message);
      setPhase(await readPushPhase(appId));
    }
    setBusy(null);
  }

  async function turnOff() {
    if (!appId || busy) return;
    setBusy('off');
    setProblem('');
    setReport(null);
    try {
      await disablePush(appId);
      setPhase('off');
      toast.success('Notifications are off for this device');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function fix() {
    if (!appId || busy) return;
    setBusy('fix');
    setProblem('');
    setReport(null);
    const result = await repairPush(appId, userId);
    if (result.ok) {
      setPhase('on');
      toast.success('This device is fixed. Press "Send me a test" to be sure.');
    } else {
      setProblem(result.message);
      setPhase(await readPushPhase(appId));
    }
    setBusy(null);
  }

  async function sendTest() {
    if (busy) return;
    setBusy('test');
    try {
      await apiFetch('/api/push/test', { method: 'POST', body: {} });
      toast.success('Test sent. It should pop up in a few seconds. If it does not, press "Check this device".');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function check() {
    if (!appId || busy) return;
    setBusy('check');
    setProblem('');
    try {
      const [facts, known] = await Promise.all([
        readDeviceFacts(appId),
        apiFetch<{ devices: KnownDevice[] }>('/api/push/devices').then(
          r => r.devices,
          () => null, // the notification service could not be asked: the rest of the check still runs
        ),
      ]);
      setReport({ diagnosis: diagnose(facts, known), known, mine: facts.subscriptionId });
    } finally {
      setBusy(null);
    }
  }

  const showTools = phase === 'on' || phase === 'stuck';
  // Chosen on the client only (the card starts in "checking"), so the page the server draws never differs from the browser's.
  const platform = showTools ? detectPlatform(navigator.userAgent, navigator.maxTouchPoints) : 'desktop';

  return (
    <section className="card p-5" aria-labelledby="push-title">
      <h2 id="push-title" className="mb-1 flex items-center gap-2 text-lg font-bold">
        <Bell size={18} className="text-accent" /> Notifications
      </h2>
      <p className="mb-4 text-sm text-ink-2">
        Get a notification on this device when a workout for today or tomorrow is added, changed or removed, plus the schedule each morning.
      </p>

      {phase === 'checking' ? <p className="text-sm text-ink-3">Checking this device…</p> : null}

      {phase === 'unconfigured' ? (
        <p className="rounded-xl border border-line-2 bg-bg px-4 py-3 text-sm text-ink-2" data-testid="push-unconfigured">
          Notifications have not been set up for this site yet. Once the notification keys are added, the button to turn them on will appear here.
        </p>
      ) : null}

      {phase === 'ios-install' ? (
        <div className="rounded-xl border border-line-2 bg-bg px-4 py-3 text-sm text-ink-2" data-testid="push-ios">
          <p className="font-semibold text-ink">First add this app to your Home Screen</p>
          <ol className="mt-2 list-decimal space-y-1 pl-5">
            <li>
              In Safari, tap the <b>Share</b> button.
            </li>
            <li>
              Choose <b>Add to Home Screen</b>, then <b>Add</b>.
            </li>
            <li>Open Athletics Hub from your Home Screen, sign in, and come back to Settings.</li>
          </ol>
          <p className="mt-2 text-xs text-ink-3">Needs iOS or iPadOS 16.4 or newer.</p>
        </div>
      ) : null}

      {phase === 'unsupported' ? (
        <p className="rounded-xl border border-line-2 bg-bg px-4 py-3 text-sm text-ink-2" data-testid="push-unsupported">
          This browser cannot receive push notifications. Try Chrome, Edge, Firefox or Safari on your phone or computer.
        </p>
      ) : null}

      {phase === 'blocked' ? (
        <p className="rounded-xl border border-line-2 bg-bg px-4 py-3 text-sm text-ink-2" data-testid="push-blocked">
          {BLOCKED_HELP}
        </p>
      ) : null}

      {phase === 'error' ? (
        <p className="rounded-xl border border-line-2 bg-bg px-4 py-3 text-sm text-ink-2" data-testid="push-error">
          Could not reach the notification service. An ad blocker or a school filter may be blocking it. Reload the page to try again.
        </p>
      ) : null}

      {phase === 'off' ? (
        <button className="btn btn-primary" onClick={turnOn} disabled={busy !== null}>
          {busy === 'on' ? <Spinner /> : <Bell size={16} />} Turn on notifications
        </button>
      ) : null}

      {phase === 'on' ? (
        <div className="space-y-3">
          <p className="flex items-center gap-2 text-sm font-semibold" data-testid="push-on">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-accent" aria-hidden /> On for this device
          </p>
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-ghost" onClick={sendTest} disabled={busy !== null}>
              {busy === 'test' ? <Spinner /> : <Send size={16} />} Send me a test
            </button>
            <button className="btn btn-ghost" onClick={check} disabled={busy !== null} data-testid="push-check">
              {busy === 'check' ? <Spinner /> : <Activity size={16} />} Check this device
            </button>
            <button className="btn btn-ghost" onClick={turnOff} disabled={busy !== null}>
              {busy === 'off' ? <Spinner /> : <BellOff size={16} />} Turn off on this device
            </button>
          </div>
        </div>
      ) : null}

      {phase === 'stuck' ? (
        <div className="space-y-3">
          <p className="rounded-xl border border-danger/40 bg-bg px-4 py-3 text-sm text-ink-2" role="alert" data-testid="push-stuck">
            <span className="font-semibold text-ink">Not working yet. </span>
            {STUCK_HELP}
          </p>
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-primary" onClick={fix} disabled={busy !== null} data-testid="push-fix">
              {busy === 'fix' ? <Spinner /> : <Wrench size={16} />} Fix this device
            </button>
            <button className="btn btn-ghost" onClick={check} disabled={busy !== null} data-testid="push-check">
              {busy === 'check' ? <Spinner /> : <Activity size={16} />} Check this device
            </button>
          </div>
        </div>
      ) : null}

      {report ? (
        <div className="mt-4 rounded-xl border border-line-2 bg-bg p-4 text-sm" data-testid="push-report">
          <p className={`flex items-start gap-2 font-semibold ${report.diagnosis.ok ? 'text-ink' : 'text-danger'}`}>
            {report.diagnosis.ok ? <Check size={16} className="mt-0.5 shrink-0 text-accent" /> : <X size={16} className="mt-0.5 shrink-0" />}
            <span>{report.diagnosis.headline}</span>
          </p>
          <ul className="mt-3 space-y-1.5">
            {report.diagnosis.checks.map(c => (
              <li key={c.label} className="flex items-start gap-2">
                {c.ok ? <Check size={14} className="mt-1 shrink-0 text-accent" aria-label="Fine" /> : <X size={14} className="mt-1 shrink-0 text-danger" aria-label="Problem" />}
                <span>
                  {c.label}: <span className={c.ok ? 'text-ink-2' : 'font-semibold text-danger'}>{c.detail}</span>
                </span>
              </li>
            ))}
          </ul>
          <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-ink-2">
            {report.diagnosis.steps.map(s => (
              <li key={s}>{s}</li>
            ))}
          </ol>
          {report.known && report.known.length > 0 ? (
            <div className="mt-3 border-t border-line pt-3">
              <p className="mb-1 text-xs font-bold uppercase tracking-widest text-ink-3">Devices signed up for your account</p>
              <ul className="space-y-1 text-ink-2">
                {report.known.map(d => (
                  <li key={d.id}>
                    {describeDevice(d)}
                    {d.id === report.mine ? <b className="text-ink"> · this device</b> : null}
                    {d.enabled ? null : ' · switched off'}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      {problem && problem !== STUCK_HELP ? (
        <p className="mt-3 text-sm text-danger" role="alert">
          {problem}
        </p>
      ) : null}

      {showTools ? (
        <details className="mt-4 rounded-xl border border-line-2 bg-bg px-4 py-3 text-sm" data-testid="push-phone-help">
          <summary className="cursor-pointer font-semibold">Says it is on, but nothing arrives?</summary>
          <p className="mt-2 text-ink-2">If the checks above all pass, the phone itself is holding the notification back. Go through these, most common first:</p>
          <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-ink-2">
            {phoneSteps(platform).map(s => (
              <li key={s}>{s}</li>
            ))}
          </ol>
        </details>
      ) : null}

      <p className="mt-4 text-xs text-ink-3">Notifications are per device: turn them on once on each phone or computer you use. You will not get a notification for changes you make yourself.</p>
    </section>
  );
}
