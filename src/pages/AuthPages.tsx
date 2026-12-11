import { useEffect, useRef, useState, type FormEvent, type ReactNode, type Ref } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useSettings, usePageTitle } from '../lib/settings';
import type { User } from '../../shared/types';
import PasskeyButton from '../components/PasskeyButton';
import PasswordField from '../components/PasswordField';
import SignupFlow from '../components/SignupFlow';
import { Alert, Button, Field, Input } from '../components/ui';

function Card({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children: ReactNode }) {
  return (
    <div className="mx-auto max-w-md py-4 sm:py-10">
      <div className="rounded-3xl border border-zinc-900 bg-zinc-950 p-5 shadow-xl sm:p-8">
        <h1 className="text-2xl font-bold">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-zinc-400">{subtitle}</p>}
        <div className="mt-6">{children}</div>
      </div>
    </div>
  );
}

function ErrorList({ error }: { error: string }) {
  if (!error) return null;
  return <Alert>{error}</Alert>;
}

const AUTH_PATHS = ['/login', '/register', '/forgot-password', '/reset-password'];
const afterLogin = (u: User, from?: string) => (from && !AUTH_PATHS.includes(from) ? from : u.role === 'ADMIN' ? '/admin' : '/');

/** Carried between the sign-in, sign-up and forgot-password pages, so nothing has to be typed twice. */
type AuthNav = { from?: string; email?: string; notice?: string };
const useAuthNav = () => (useLocation().state || {}) as AuthNav;

function PinInput({ value, onChange, inputRef }: { value: string; onChange: (v: string) => void; inputRef: Ref<HTMLInputElement> }) {
  return (
    <Input
      ref={inputRef}
      id="pin"
      type="password"
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
      inputMode="numeric"
      autoComplete="off"
      placeholder="••••••"
      className="text-center font-mono text-lg tracking-[0.5em]"
      required
    />
  );
}

export function LoginPage() {
  usePageTitle('Sign in');
  const { login, user } = useAuth();
  const navigate = useNavigate();
  const nav = useAuthNav();
  const [email, setEmail] = useState(nav.email || '');
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const [needsPin, setNeedsPin] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pinRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (user) navigate(afterLogin(user, nav.from), { replace: true });
  }, [user, nav.from, navigate]);
  useEffect(() => {
    if (needsPin && !busy) pinRef.current?.focus();
  }, [needsPin, busy]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await login(email.trim(), password, needsPin ? pin : undefined);
    } catch (x: any) {
      if (x.data?.requiresPin) {
        setPin('');
        setNeedsPin(true);
        setError(needsPin ? x.message : '');
      } else {
        setError(x.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const back = () => {
    setNeedsPin(false);
    setPin('');
    setPassword('');
    setError('');
  };
  const carry: AuthNav = { from: nav.from, email: email.includes('@') ? email.trim() : undefined };

  if (needsPin) {
    return (
      <Card title="Enter your PIN" subtitle="One more step: your 6-digit admin security PIN.">
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="pin" className="flex items-center gap-1.5 text-sm font-medium text-brand-300">
              <ShieldCheck className="h-4 w-4" /> Security PIN
            </label>
            <PinInput value={pin} onChange={setPin} inputRef={pinRef} />
          </div>
          <ErrorList error={error} />
          <Button type="submit" loading={busy} disabled={pin.length !== 6} className="w-full">Verify PIN &amp; sign in</Button>
        </form>
        <button type="button" onClick={back} className="mt-6 inline-flex min-h-11 items-center text-sm text-zinc-400 hover:text-white sm:min-h-9">← Back to sign in</button>
      </Card>
    );
  }

  return (
    <Card title="Welcome back" subtitle="Sign in to your account.">
      {nav.notice && <div className="mb-4"><Alert kind="success">{nav.notice}</Alert></div>}
      <PasskeyButton />
      <div className="my-6 flex items-center gap-3 text-xs uppercase tracking-wider text-zinc-600">
        <span className="h-px flex-1 bg-zinc-800" /> or with your password <span className="h-px flex-1 bg-zinc-800" />
      </div>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Email or username">
          <Input value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} required autoFocus={!nav.email} />
        </Field>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label htmlFor="login-password" className="text-sm font-medium text-zinc-300">Password</label>
            <Link to="/forgot-password" state={carry} className="inline-flex min-h-9 items-center text-xs text-brand-400 hover:underline">Forgot password?</Link>
          </div>
          <PasswordField id="login-password" value={password} onChange={setPassword} autoComplete="current-password" autoFocus={!!nav.email} />
        </div>
        <ErrorList error={error} />
        <Button type="submit" loading={busy} className="w-full">Sign in</Button>
      </form>
      <p className="mt-6 text-center text-sm text-zinc-400">
        New here? <Link to="/register" state={carry} className="text-brand-400 hover:underline">Create an account</Link>
      </p>
    </Card>
  );
}

export function RegisterPage() {
  usePageTitle('Create account');
  const { user } = useAuth();
  const { settings } = useSettings();
  const navigate = useNavigate();
  const nav = useAuthNav();

  useEffect(() => {
    if (user) navigate(nav.from && !AUTH_PATHS.includes(nav.from) ? nav.from : '/', { replace: true });
  }, [user, nav.from, navigate]);
  const carry: AuthNav = { from: nav.from };

  if (!settings.allowRegistration) {
    return <Card title="Sign-ups are closed">New accounts can't be created right now. <Link to="/login" className="text-brand-400">Sign in</Link></Card>;
  }

  return (
    <Card title={`Join ${settings.siteName}`} subtitle="You must be 18 or older to create an account. You’ll save a passkey on this device to finish.">
      <SignupFlow />
      <p className="mt-6 text-center text-sm text-zinc-400">
        Already have an account? <Link to="/login" state={carry} className="text-brand-400 hover:underline">Sign in</Link>
      </p>
    </Card>
  );
}

/**
 * Forgotten password: shows the hint saved at sign-up. Then the way back in is a passkey,
 * after which the account page lets the person choose a new password.
 */
export function ForgotPasswordPage() {
  usePageTitle('Forgot password');
  const navigate = useNavigate();
  const { settings } = useSettings();
  const nav = useAuthNav();
  const [email, setEmail] = useState(nav.email || '');
  // undefined: not asked yet. null: no hint saved (or no such account, which looks the same).
  const [hint, setHint] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const showHint = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api.post<{ hint: string | null }>('/auth/password-hint', { email: email.trim() });
      setHint(r.hint);
    } catch (x: any) {
      setError(x.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      title={hint === undefined ? 'Forgot your password?' : 'Your password hint'}
      subtitle={hint === undefined ? 'We’ll show the hint you saved when you joined.' : 'Use it to remember your password, or sign in with your passkey.'}
    >
      {hint === undefined ? (
        <form onSubmit={showHint} className="space-y-4">
          <Field label="Email">
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" autoCapitalize="none" required autoFocus />
          </Field>
          <ErrorList error={error} />
          <Button type="submit" loading={busy} className="w-full">Show my hint</Button>
        </form>
      ) : (
        <div className="space-y-6">
          {hint ? (
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Your hint</p>
              <p className="mt-1 break-words text-lg" data-testid="password-hint">{hint}</p>
            </div>
          ) : (
            <Alert kind="info">No hint is saved for this email. Sign in with your passkey instead.</Alert>
          )}
          <div className="space-y-3">
            <p className="text-sm text-zinc-400">
              Sign in with the passkey you saved when you joined. Then you can choose a new password on your account page.
            </p>
            <PasskeyButton onDone={() => navigate('/account', { replace: true, state: { notice: 'You’re signed in. Choose a new password below if you want one.' } satisfies AuthNav })} />
          </div>
          <button type="button" onClick={() => setHint(undefined)} className="block text-sm text-zinc-400 hover:text-white">Use a different email</button>
        </div>
      )}
      {hint !== undefined && settings.contactEmail && (
        <p className="mt-6 text-sm text-zinc-500">
          Can’t get in? <a href={`mailto:${settings.contactEmail}`} className="text-brand-400 hover:underline">Contact the site</a>.
        </p>
      )}
      <Link to="/login" state={{ from: nav.from, email: email.trim() || undefined } satisfies AuthNav} className="mt-6 inline-flex min-h-11 items-center text-sm text-zinc-400 hover:text-white sm:min-h-9">
        ← Back to sign in
      </Link>
    </Card>
  );
}

