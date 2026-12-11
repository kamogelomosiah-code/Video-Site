import { useState, type FormEvent } from 'react';
import { Fingerprint } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { createPasskey, passkeyError, passkeysSupported } from '../lib/passkey';
import { checkPassword } from '../../shared/password';
import type { User } from '../../shared/types';
import PasswordField from './PasswordField';
import PasswordStrength from './PasswordStrength';
import { Alert, Button, Field, Input, cx } from './ui';

type Details = { name: string; email: string; password: string; confirm: string; hint: string; role: 'CONSUMER' | 'CREATOR' };

/**
 * Creating an account, in two steps: the details, then a passkey saved on this device.
 * The passkey is required (it's how a forgotten password gets replaced), so the account is only
 * created once the passkey has been saved.
 */
export default function SignupFlow({ source, onDone }: { source?: string; onDone?: (user: User) => void }) {
  const { setSession } = useAuth();
  const [step, setStep] = useState<'details' | 'passkey'>('details');
  const [form, setForm] = useState<Details>({ name: '', email: '', password: '', confirm: '', hint: '', role: 'CONSUMER' });
  const [pending, setPending] = useState<{ challengeId: string; options: any } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [failures, setFailures] = useState<string[]>([]);
  const canPasskey = passkeysSupported();
  const set = (k: keyof Details) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  const sendDetails = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setFailures([]);
    const email = form.email.trim().toLowerCase();
    const name = form.name.trim();
    const pw = checkPassword(form.password, { email, name });
    if (!pw.ok) {
      setError('Please choose a stronger password.');
      setFailures(pw.failures);
      return;
    }
    if (form.password !== form.confirm) return setError('Passwords do not match.');
    if (form.hint.trim() && form.hint.toLowerCase().includes(form.password.toLowerCase())) {
      return setError('Your hint must not contain your password.');
    }
    setBusy(true);
    try {
      const r = await api.post<{ challengeId?: string; options?: any; user?: User; token?: string }>('/auth/register', {
        name, email, password: form.password, role: form.role, hint: form.hint.trim(), source, passkey: canPasskey,
      });
      if (r.token && r.user) {
        setSession(r.user, r.token);
        onDone?.(r.user);
        return;
      }
      setPending({ challengeId: r.challengeId!, options: r.options });
      setStep('passkey');
    } catch (x: any) {
      setError(x.message);
      setFailures(x.data?.passwordFailures || []);
    } finally {
      setBusy(false);
    }
  };

  const createAccount = async () => {
    if (!pending) return;
    setBusy(true);
    setError('');
    try {
      const response = await createPasskey(pending.options);
      const r = await api.post<{ user: User; token: string }>('/auth/register/finish', { challengeId: pending.challengeId, response });
      setSession(r.user, r.token);
      onDone?.(r.user);
    } catch (x: any) {
      if (x instanceof ApiError) {
        // The sign-up timed out or the email was taken meanwhile: start again from the details.
        if (x.status === 409 || (x.status === 400 && /start again/.test(x.message))) {
          setStep('details');
          setPending(null);
        }
        setError(x.message);
      } else {
        setError(passkeyError(x));
      }
    } finally {
      setBusy(false);
    }
  };

  const skipPasskey = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await api.post<{ user: User; token: string }>('/auth/register', {
        name: form.name.trim(), email: form.email.trim().toLowerCase(), password: form.password, role: form.role, hint: form.hint.trim(), source, passkey: false,
      });
      setSession(r.user, r.token);
      onDone?.(r.user);
    } catch (x: any) {
      setError(x.message);
    } finally {
      setBusy(false);
    }
  };

  if (step === 'passkey') {
    return (
      <div className="space-y-5" data-testid="passkey-step">
        <div className="rounded-2xl border border-brand-500/30 bg-brand-500/10 p-4">
          <div className="flex gap-3">
            <Fingerprint className="mt-0.5 h-6 w-6 shrink-0 text-brand-300" />
            <div>
              <p className="font-semibold">Save a passkey on this device</p>
              <p className="mt-1 text-sm text-zinc-300">
                A passkey signs you in with your fingerprint, face or screen lock. If you ever forget your password, it gets you back in.
                You can also skip this and use just your password.
              </p>
            </div>
          </div>
        </div>
        <p className="text-sm text-zinc-400">Your device will ask you to confirm it’s you. Passkeys are kept by your phone, computer or password manager.</p>
        {error && <Alert>{error}</Alert>}
        <Button onClick={createAccount} loading={busy} className="h-12 w-full text-base" data-testid="create-passkey">
          <Fingerprint className="h-5 w-5" /> Save passkey and create account
        </Button>
        <button type="button" onClick={skipPasskey} disabled={busy} className="block w-full text-center text-sm text-zinc-300 hover:text-white">
          Skip — create my account with just a password
        </button>
        <button type="button" onClick={() => { setStep('details'); setError(''); }} className="block w-full text-center text-sm text-zinc-400 hover:text-white">
          ← Change my details
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={sendDetails} className="space-y-4" data-testid="signup-form">
      <Field label="Your name">
        <Input value={form.name} onChange={(e) => set('name')(e.target.value)} autoComplete="name" required maxLength={80} />
      </Field>
      <Field label="Email">
        <Input type="email" value={form.email} onChange={(e) => set('email')(e.target.value)} autoComplete="email" autoCapitalize="none" required />
      </Field>
      <Field label="Password">
        <PasswordField value={form.password} onChange={set('password')} autoComplete="new-password" label="Password" />
      </Field>
      <PasswordStrength password={form.password} context={{ email: form.email, name: form.name }} />
      <Field label="Confirm password" error={form.confirm && form.confirm !== form.password ? 'Passwords do not match' : undefined}>
        <PasswordField value={form.confirm} onChange={set('confirm')} autoComplete="new-password" label="Confirm password" />
      </Field>
      <Field
        label="Password hint (optional)"
        hint="A reminder only you would understand, such as “first pet + birth year”. Don’t write the password itself. Anyone who types your email on the Forgot password page can see this hint."
      >
        <Input value={form.hint} onChange={(e) => set('hint')(e.target.value)} maxLength={120} autoComplete="off" />
      </Field>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-zinc-300">I want to</legend>
        <div className="grid grid-cols-2 gap-2">
          {[{ v: 'CONSUMER', t: 'Watch', d: 'Browse & comment' }, { v: 'CREATOR', t: 'Create', d: 'I make content' }].map((o) => (
            <label key={o.v} className={cx('cursor-pointer rounded-xl border p-3', form.role === o.v ? 'border-brand-500 bg-brand-500/10' : 'border-zinc-800')}>
              <input type="radio" name="role" value={o.v} checked={form.role === o.v} onChange={() => setForm((f) => ({ ...f, role: o.v as Details['role'] }))} className="sr-only" />
              <span className="block text-sm font-semibold">{o.t}</span>
              <span className="block text-xs text-zinc-500">{o.d}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {error && (
        <Alert>
          {error}
          {!!failures.length && <ul className="mt-1 list-disc pl-4">{failures.map((f) => <li key={f}>{f}</li>)}</ul>}
        </Alert>
      )}
      <Button type="submit" loading={busy} className="h-12 w-full text-base">{canPasskey ? 'Continue' : 'Create account'}</Button>
      <p className="text-center text-xs text-zinc-500">
        By joining you confirm you’re 18+ and agree to the terms and privacy policy.
      </p>
    </form>
  );
}
