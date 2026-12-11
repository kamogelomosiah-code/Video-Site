import { useState, type FormEvent } from 'react';
import { Fingerprint } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { createPasskey, markJustSignedIn, passkeyError, passkeysSupported, rememberFingerprint } from '../lib/passkey';
import { pinProblem } from '../../shared/pin';
import type { User } from '../../shared/types';
import PinInput from './PinInput';
import SecurityQuestions, { newQuestions, questionsProblem, type QA } from './SecurityQuestions';
import { Alert, Button, Field, Input, cx } from './ui';

type Details = { name: string; email: string; pin: string; confirm: string; hint: string; role: 'CONSUMER' | 'CREATOR' };

/**
 * Creating an account: name, email, a 6-digit PIN and three one-word security questions (for a forgotten PIN).
 * Then, optionally, a fingerprint (passkey) saved on this device.
 */
export default function SignupFlow({ source, onDone }: { source?: string; onDone?: (user: User) => void }) {
  const { setSession } = useAuth();
  const [step, setStep] = useState<'details' | 'passkey'>('details');
  const [form, setForm] = useState<Details>({ name: '', email: '', pin: '', confirm: '', hint: '', role: 'CONSUMER' });
  const [questions, setQuestions] = useState<QA[]>(newQuestions());
  const [pending, setPending] = useState<{ challengeId: string; options: any } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const canPasskey = passkeysSupported();
  const set = (k: keyof Details) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  const sendDetails = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    const email = form.email.trim().toLowerCase();
    const name = form.name.trim();
    const bad = pinProblem(form.pin);
    if (bad) return setError(bad);
    if (form.pin !== form.confirm) return setError('The two PINs do not match.');
    const qBad = questionsProblem(questions);
    if (qBad) return setError(qBad);
    if (form.hint.trim() && form.hint.includes(form.pin)) return setError('Your hint must not contain your PIN.');
    setBusy(true);
    try {
      const r = await api.post<{ challengeId?: string; options?: any; user?: User; token?: string }>('/auth/register', {
        name, email, pin: form.pin, questions, role: form.role, hint: form.hint.trim(), source, passkey: canPasskey,
      });
      if (r.token && r.user) {
        setSession(r.user, r.token);
        markJustSignedIn();
        onDone?.(r.user);
        return;
      }
      setPending({ challengeId: r.challengeId!, options: r.options });
      setStep('passkey');
    } catch (x: any) {
      setError(x.message);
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
      rememberFingerprint();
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
        name: form.name.trim(), email: form.email.trim().toLowerCase(), pin: form.pin, questions, role: form.role, hint: form.hint.trim(), source, passkey: false,
      });
      setSession(r.user, r.token);
      markJustSignedIn();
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
              <p className="font-semibold">Sign in with your fingerprint next time</p>
              <p className="mt-1 text-sm text-zinc-300">
                Next time, just touch your fingerprint to sign in: no PIN to type. Your device uses your fingerprint, face or screen lock.
                You can skip this and sign in with your PIN.
              </p>
            </div>
          </div>
        </div>
        <p className="text-sm text-zinc-400">Your device will ask you to confirm it’s you. Passkeys are kept by your phone, computer or password manager.</p>
        {error && <Alert>{error}</Alert>}
        <Button onClick={createAccount} loading={busy} className="h-12 w-full text-base" data-testid="create-passkey">
          <Fingerprint className="h-5 w-5" /> Use fingerprint and create account
        </Button>
        <button type="button" onClick={skipPasskey} disabled={busy} className="block w-full text-center text-sm text-zinc-300 hover:text-white">
          Skip — create my account, I’ll use my PIN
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
      <Field label="Choose a 6-digit PIN" hint="You’ll use this to sign in. Numbers only.">
        <PinInput id="signup-pin" value={form.pin} onChange={set('pin')} autoComplete="new-password" />
      </Field>
      <Field label="Type the PIN again" error={form.confirm.length === 6 && form.confirm !== form.pin ? 'The two PINs do not match' : undefined}>
        <PinInput id="signup-pin2" value={form.confirm} onChange={set('confirm')} autoComplete="new-password" label="Confirm PIN" />
      </Field>
      <div className="space-y-2">
        <p className="text-sm font-medium text-zinc-300">If you forget your PIN</p>
        <p className="text-xs text-zinc-500">Answer these with one word each. You’ll be asked them to set a new PIN.</p>
        <SecurityQuestions value={questions} onChange={setQuestions} />
      </div>
      <Field
        label="PIN hint (optional)"
        hint="A reminder only you would understand. Don’t write the PIN itself. Anyone who types your email on the Forgot PIN page can see this hint."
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
      {error && <Alert>{error}</Alert>}
      <Button type="submit" loading={busy} className="h-12 w-full text-base">{canPasskey ? 'Continue' : 'Create account'}</Button>
      <p className="text-center text-xs text-zinc-500">
        By joining you confirm you’re 18+ and agree to the terms and privacy policy.
      </p>
    </form>
  );
}
