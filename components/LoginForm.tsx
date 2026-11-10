'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Eye, EyeOff, LogIn } from 'lucide-react';
import { apiFetch, errorMessage } from '@/components/api';
import { Field, Spinner } from '@/components/ui';

export function LoginForm() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const userRef = useRef<HTMLInputElement>(null);

  // Focus after load instead of using `autoFocus`: browsers add attributes to an auto-focused field before
  // React hydrates, which causes a harmless but noisy hydration warning.
  useEffect(() => {
    userRef.current?.focus();
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch<{ mustChangePassword: boolean }>('/api/auth/login', { body: { username, password } });
      // A full page load (not a client-side navigation) so the new session cookie is picked up everywhere, including the theme.
      window.location.assign(res.mustChangePassword ? '/change-password' : '/dashboard');
    } catch (err) {
      setError(errorMessage(err));
      setPassword('');
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <Field label="Username">
        <input
          ref={userRef}
          className="input"
          value={username}
          onChange={e => setUsername(e.target.value)}
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
        />
      </Field>
      <Field label="Password">
        <div className="relative">
          <input
            className="input pr-11"
            type={show ? 'text' : 'password'}
            value={password}
            onChange={e => setPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
          <button
            type="button"
            onClick={() => setShow(s => !s)}
            className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-ink-3 hover:text-ink"
            aria-label={show ? 'Hide password' : 'Show password'}
          >
            {show ? <EyeOff size={18} /> : <Eye size={18} />}
          </button>
        </div>
      </Field>

      <div role="alert" aria-live="polite" className={error ? 'rounded-lg bg-danger-sub px-3 py-2 text-sm text-danger' : 'sr-only'}>
        {error}
      </div>

      <button className="btn btn-primary btn-lg w-full" disabled={busy || !username || !password}>
        {busy ? <Spinner /> : <LogIn size={18} />}
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
    </form>
  );
}
