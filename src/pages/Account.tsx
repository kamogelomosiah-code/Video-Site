import { useEffect, useState, type FormEvent } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { Fingerprint } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { createPasskey, passkeyError, passkeysSupported } from '../lib/passkey';
import { usePageTitle } from '../lib/settings';
import { checkPassword } from '../../shared/password';
import PasswordStrength from '../components/PasswordStrength';
import { Alert, Button, Field, ImageInput, Input, Textarea, useToast } from '../components/ui';
import type { User } from '../../shared/types';

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-zinc-900 bg-zinc-950 p-5 sm:p-6">
      <h2 className="mb-4 text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

type Passkey = { id: string; name: string; createdAt: string; lastUsedAt: string | null };
const shortDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');

/** The passkeys saved for this account: add one on this device, or remove one (the last one stays). */
function PasskeysSection() {
  const { toast } = useToast();
  const [list, setList] = useState<Passkey[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get<{ passkeys: Passkey[] }>('/auth/passkeys').then((r) => setList(r.passkeys)).catch((e) => setError(e.message));
  }, []);

  const add = async () => {
    setBusy('add');
    setError('');
    try {
      const start = await api.post<{ challengeId: string; options: any }>('/auth/passkeys/start');
      const response = await createPasskey(start.options);
      const r = await api.post<{ passkeys: Passkey[] }>('/auth/passkeys/finish', { challengeId: start.challengeId, response });
      setList(r.passkeys);
      toast('Passkey saved on this device');
    } catch (e: any) {
      setError(e?.status ? e.message : passkeyError(e));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (p: Passkey) => {
    if (!window.confirm(`Remove “${p.name}”? You won’t be able to sign in with it on that device any more.`)) return;
    setBusy(p.id);
    setError('');
    try {
      const r = await api.del<{ passkeys: Passkey[] }>(`/auth/passkeys/${p.id}`);
      setList(r.passkeys);
      toast('Passkey removed');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Section title="Passkeys">
      <p className="mb-4 text-sm text-zinc-400">
        A passkey signs you in with your fingerprint, face or screen lock, with no password to type. Keep at least one, so you can always get back in.
      </p>
      {list === null ? (
        <div className="skeleton h-16 rounded-2xl" />
      ) : list.length === 0 ? (
        <Alert kind="info">No passkey on this account yet. Add one on this device.</Alert>
      ) : (
        <ul className="divide-y divide-zinc-900 overflow-hidden rounded-2xl border border-zinc-900">
          {list.map((p) => (
            <li key={p.id} className="flex items-center gap-3 p-3.5">
              <Fingerprint className="h-5 w-5 shrink-0 text-brand-300" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{p.name}</p>
                <p className="text-xs text-zinc-500">
                  Added {shortDate(p.createdAt)}{p.lastUsedAt ? ` · last used ${shortDate(p.lastUsedAt)}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => remove(p)}
                disabled={list.length <= 1 || busy !== null}
                className="ripple flex h-11 items-center rounded-full px-3 text-sm text-red-300 sm:h-10 hover:bg-red-950/40 disabled:text-zinc-600 disabled:hover:bg-transparent"
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      {list && list.length === 1 && <p className="mt-2 text-xs text-zinc-500">Your only passkey can’t be removed.</p>}
      {error && <div className="mt-4"><Alert>{error}</Alert></div>}
      {passkeysSupported() ? (
        <Button variant="secondary" className="mt-4 w-full sm:w-auto" loading={busy === 'add'} onClick={add} disabled={busy !== null && busy !== 'add'}>
          <Fingerprint className="h-4 w-4" /> Add a passkey on this device
        </Button>
      ) : (
        <p className="mt-4 text-sm text-zinc-500">This browser can’t create passkeys. Try a recent Chrome, Edge, Safari or Firefox.</p>
      )}
    </Section>
  );
}

/** The password hint: shown to anyone who types this account's email on the Forgot password page. */
function HintSection() {
  const { user, setUser } = useAuth();
  const { toast } = useToast();
  const [hint, setHint] = useState(user?.hint || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api.put<{ user: User }>('/auth/profile', { hint: hint.trim() });
      setUser(r.user);
      toast(hint.trim() ? 'Hint saved' : 'Hint removed');
    } catch (x: any) {
      setError(x.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title="Password hint">
      <form onSubmit={save} className="space-y-4">
        <Field
          label="Your hint"
          hint="A reminder only you would understand. Don’t write the password itself. Anyone who types your email on the Forgot password page can see it."
        >
          <Input value={hint} onChange={(e) => setHint(e.target.value)} maxLength={120} autoComplete="off" />
        </Field>
        {error && <Alert>{error}</Alert>}
        <Button type="submit" loading={busy}>Save hint</Button>
      </form>
    </Section>
  );
}

/** Profile + password (+ PIN for admins). Used on /account and inside the admin panel. */
export function AccountForms({ notice }: { notice?: string }) {
  const { user, setUser } = useAuth();
  const { toast } = useToast();
  const [profile, setProfile] = useState({ name: user?.name || '', bio: user?.bio || '', avatarUrl: user?.avatarUrl || '' });
  const [pw, setPw] = useState({ currentPassword: '', password: '', confirm: '' });
  const [pin, setPin] = useState('');
  const [pinPassword, setPinPassword] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [pwError, setPwError] = useState<{ msg: string; failures?: string[] } | null>(null);
  if (!user) return null;
  const isAdmin = user.role === 'ADMIN';

  const save = async (kind: string, body: Record<string, unknown>, after?: () => void) => {
    setBusy(kind);
    try {
      const r = await api.put<{ user: User }>('/auth/profile', body);
      setUser(r.user);
      after?.();
      toast('Saved');
      return true;
    } catch (x: any) {
      if (kind === 'password') setPwError({ msg: x.message, failures: x.data?.passwordFailures });
      else toast(x.message, 'error');
      return false;
    } finally {
      setBusy(null);
    }
  };

  const savePassword = (e: FormEvent) => {
    e.preventDefault();
    setPwError(null);
    const check = checkPassword(pw.password, { email: user.email, name: user.name });
    if (!check.ok) return setPwError({ msg: 'Please choose a stronger password.', failures: check.failures });
    if (pw.password !== pw.confirm) return setPwError({ msg: 'New passwords do not match.' });
    save('password', { currentPassword: pw.currentPassword, password: pw.password }, () => setPw({ currentPassword: '', password: '', confirm: '' }));
  };

  return (
    <div className="space-y-6">
      {notice && <Alert kind="success">{notice}</Alert>}

      <Section title="Profile">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save('profile', profile);
          }}
          className="space-y-4"
        >
          <Field label="Display name">
            <Input value={profile.name} onChange={(e) => setProfile({ ...profile, name: e.target.value })} required maxLength={80} />
          </Field>
          <Field label="Email" hint="Contact an admin to change your email.">
            <Input value={user.email || ''} disabled />
          </Field>
          <Field label="Profile picture" group>
            <ImageInput value={profile.avatarUrl} onChange={(avatarUrl) => setProfile({ ...profile, avatarUrl })} label="Profile picture" />
          </Field>
          <Field label="Bio">
            <Textarea value={profile.bio} onChange={(e) => setProfile({ ...profile, bio: e.target.value })} maxLength={1000} />
          </Field>
          <Button type="submit" loading={busy === 'profile'}>Save profile</Button>
        </form>
      </Section>

      {!isAdmin && <PasskeysSection />}
      {!isAdmin && <HintSection />}

      <Section title="Change password">
        <form onSubmit={savePassword} className="space-y-4">
          <Field label="Current password" hint="Not needed right after you sign in with a passkey.">
            <Input type="password" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} autoComplete="current-password" />
          </Field>
          <Field label="New password">
            <Input type="password" value={pw.password} onChange={(e) => setPw({ ...pw, password: e.target.value })} autoComplete="new-password" required />
          </Field>
          <PasswordStrength password={pw.password} context={{ email: user.email, name: user.name }} />
          <Field label="Confirm new password">
            <Input type="password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} autoComplete="new-password" required />
          </Field>
          {pwError && (
            <Alert>
              {pwError.msg}
              {!!pwError.failures?.length && <ul className="mt-1 list-disc pl-4">{pwError.failures.map((f) => <li key={f}>{f}</li>)}</ul>}
            </Alert>
          )}
          <Button type="submit" loading={busy === 'password'}>Update password</Button>
        </form>
      </Section>

      {isAdmin && (
        <Section title="Admin security PIN">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              save('pin', { pin, currentPassword: pinPassword }, () => { setPin(''); setPinPassword(''); });
            }}
            className="space-y-4"
          >
            <Field label="New 6-digit PIN" hint="Asked for every time you sign in as admin.">
              <Input value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" className="max-w-40 font-mono tracking-widest" required />
            </Field>
            <Field label="Your password" hint="Needed to change the PIN.">
              <Input type="password" value={pinPassword} onChange={(e) => setPinPassword(e.target.value)} autoComplete="current-password" required />
            </Field>
            <Button type="submit" loading={busy === 'pin'} disabled={pin.length !== 6 || !pinPassword}>Update PIN</Button>
          </form>
        </Section>
      )}
    </div>
  );
}

export default function AccountPage() {
  usePageTitle('My account');
  const { user, loading } = useAuth();
  const location = useLocation();
  const notice = (location.state as { notice?: string } | null)?.notice;
  if (!loading && !user) return <Navigate to="/login" state={{ from: '/account' }} replace />;
  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="mb-6 text-2xl font-bold">My account</h1>
      <AccountForms notice={notice} />
    </div>
  );
}
