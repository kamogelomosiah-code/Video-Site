import { useEffect, useRef, useState, type FormEvent, type ReactNode, type Ref } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useSettings, usePageTitle } from '../lib/settings';
import type { User } from '../../shared/types';
import PasskeyButton from '../components/PasskeyButton';
import PinInput from '../components/PinInput';
import SecretField, { type SecretMode } from '../components/SecretField';
import SignupFlow from '../components/SignupFlow';
import { Alert, Button, Field, Input } from '../components/ui';
import { pinProblem } from '../../shared/pin';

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

export function LoginPage() {
  usePageTitle('Sign in');
  const { login, user } = useAuth();
  const navigate = useNavigate();
  const nav = useAuthNav();
  const [email, setEmail] = useState(nav.email || '');
  const [password, setPassword] = useState('');
  const [mode, setMode] = useState<SecretMode>('pin');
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
  // A username (no @) is an admin or an older account, which use a password; everyone else uses their PIN.
  const typedUsername = !!email.trim() && !email.includes('@');
  const secretMode: SecretMode = typedUsername ? 'password' : mode;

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
        <SecretField
          id="login-secret"
          value={password}
          onChange={setPassword}
          mode={secretMode}
          onMode={setMode}
          canSwitch={!typedUsername}
          autoFocus={!!nav.email}
          forgotState={carry}
        />
        <ErrorList error={error} />
        <Button type="submit" loading={busy} disabled={secretMode === 'pin' && password.length !== 6} className="w-full">Sign in</Button>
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
    <Card title={`Join ${settings.siteName}`} subtitle="You must be 18 or older to create an account. Choose a 6-digit PIN. It takes a minute.">
      <SignupFlow />
      <p className="mt-6 text-center text-sm text-zinc-400">
        Already have an account? <Link to="/login" state={carry} className="text-brand-400 hover:underline">Sign in</Link>
      </p>
    </Card>
  );
}

/**
 * Forgotten PIN: shows the hint saved at sign-up. If that isn't enough, the person answers the three
 * one-word questions they chose when they joined, picks a new PIN, and is signed in.
 */
export function ForgotPasswordPage() {
  usePageTitle('Forgot PIN');
  const navigate = useNavigate();
  const { settings } = useSettings();
  const { setSession } = useAuth();
  const nav = useAuthNav();
  const [email, setEmail] = useState(nav.email || '');
  // undefined: not asked yet.
  const [found, setFound] = useState<{ hint: string | null; questions: { id: string; text: string }[] } | undefined>(undefined);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const showQuestions = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api.post<{ hint: string | null; questions: { id: string; text: string }[] }>('/auth/password-hint', { email: email.trim() });
      setAnswers({});
      setFound(r);
    } catch (x: any) {
      setError(x.message);
    } finally {
      setBusy(false);
    }
  };

  const reset = async (e: FormEvent) => {
    e.preventDefault();
    if (!found) return;
    const bad = pinProblem(pin);
    if (bad) return setError(bad);
    if (pin !== again) return setError('The two PINs do not match.');
    setBusy(true);
    setError('');
    try {
      const r = await api.post<{ user: User; token: string }>('/auth/pin-reset', {
        email: email.trim(),
        pin,
        answers: found.questions.map((q) => ({ id: q.id, answer: (answers[q.id] || '').trim() })),
      });
      setSession(r.user, r.token);
      navigate('/account', { replace: true, state: { notice: 'Your PIN is changed and you’re signed in.' } satisfies AuthNav });
    } catch (x: any) {
      setError(x.message);
    } finally {
      setBusy(false);
    }
  };

  const filled = !!found && found.questions.every((q) => (answers[q.id] || '').trim());

  return (
    <Card
      title={found === undefined ? 'Forgot your PIN?' : 'Get back in'}
      subtitle={found === undefined ? 'Enter your email. We’ll show your hint and ask your three questions.' : 'Answer your three questions with one word each, then choose a new PIN.'}
    >
      {found === undefined ? (
        <form onSubmit={showQuestions} className="space-y-4">
          <Field label="Email">
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" autoCapitalize="none" required autoFocus />
          </Field>
          <ErrorList error={error} />
          <Button type="submit" loading={busy} className="w-full">Continue</Button>
        </form>
      ) : (
        <div className="space-y-6">
          {found.hint && (
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Your PIN hint</p>
              <p className="mt-1 break-words text-lg" data-testid="password-hint">{found.hint}</p>
            </div>
          )}
          <form onSubmit={reset} className="space-y-4" data-testid="reset-form">
            {found.questions.map((q, i) => (
              <Field key={q.id} label={q.text}>
                <Input
                  value={answers[q.id] || ''}
                  onChange={(e) => setAnswers((a) => ({ ...a, [q.id]: e.target.value.replace(/\s/g, '').slice(0, 30) }))}
                  placeholder="One word"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  autoFocus={i === 0}
                  data-testid={`reset-answer-${i}`}
                  required
                />
              </Field>
            ))}
            <Field label="New 6-digit PIN">
              <PinInput id="reset-pin" value={pin} onChange={setPin} autoComplete="new-password" />
            </Field>
            <Field label="Type the new PIN again">
              <PinInput id="reset-pin2" value={again} onChange={setAgain} autoComplete="new-password" label="Confirm new PIN" />
            </Field>
            <ErrorList error={error} />
            <Button type="submit" loading={busy} disabled={!filled || pin.length !== 6 || again.length !== 6} className="w-full">Set new PIN and sign in</Button>
          </form>
          <div className="space-y-3">
            <p className="text-sm text-zinc-400">Have a fingerprint saved on this device? You can sign in with it instead.</p>
            <PasskeyButton onDone={() => navigate('/account', { replace: true, state: { notice: 'You’re signed in.' } satisfies AuthNav })} />
          </div>
          <button type="button" onClick={() => { setFound(undefined); setError(''); }} className="block text-sm text-zinc-400 hover:text-white">Use a different email</button>
        </div>
      )}
      {found !== undefined && settings.contactEmail && (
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
