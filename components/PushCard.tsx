'use client';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Bell, BellOff, Send } from 'lucide-react';
import { apiFetch, errorMessage } from '@/components/api';
import { Spinner } from '@/components/ui';
import { BLOCKED_HELP, disablePush, enablePush, readPushPhase, type PushPhase } from '@/components/push';

/** The "Notifications" card on the Settings page: turn push on or off for this device and send yourself a test. */
export function PushCard({ appId, userId }: { appId: string | null; userId: string }) {
  const [phase, setPhase] = useState<PushPhase>('checking');
  const [busy, setBusy] = useState<'on' | 'off' | 'test' | null>(null);
  const [problem, setProblem] = useState('');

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

  async function sendTest() {
    if (busy) return;
    setBusy('test');
    try {
      await apiFetch('/api/push/test', { method: 'POST', body: {} });
      toast.success('Test sent. It should pop up in a few seconds.');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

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
            <button className="btn btn-ghost" onClick={turnOff} disabled={busy !== null}>
              {busy === 'off' ? <Spinner /> : <BellOff size={16} />} Turn off on this device
            </button>
          </div>
        </div>
      ) : null}

      {problem ? (
        <p className="mt-3 text-sm text-danger" role="alert">
          {problem}
        </p>
      ) : null}

      <p className="mt-4 text-xs text-ink-3">Notifications are per device: turn them on once on each phone or computer you use. You will not get a notification for changes you make yourself.</p>
    </section>
  );
}
