import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Fingerprint, ShieldCheck } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { fingerprintAvailable, fingerprintOnThisDevice, passkeyError, passkeysSupported } from '../lib/passkey';
import PinInput from './PinInput';
import { Alert, Button, cx } from './ui';

/**
 * "Sign in with a passkey": one tap, then the device confirms it's you (fingerprint, face or screen lock).
 * An admin who has a PIN is asked for it next, the same as after a password.
 */
export default function PasskeyButton({ onDone, className }: { onDone?: () => void; className?: string }) {
  const { loginWithPasskey, completePasskeyPin } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // The sign-in waiting for the PIN (admins only), and what has been typed so far.
  const [pinFor, setPinFor] = useState<string | null>(null);
  const [pin, setPin] = useState('');
  // True when this device has a fingerprint, face or screen-lock sensor: then say "fingerprint".
  const [sensor, setSensor] = useState(true);
  useEffect(() => { fingerprintAvailable().then(setSensor); }, []);
  const pinRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (pinFor) pinRef.current?.focus();
  }, [pinFor]);

  if (!passkeysSupported()) return null;

  const go = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await loginWithPasskey();
      if ('requiresPin' in r) {
        setPin('');
        setPinFor(r.challengeId);
        return;
      }
      onDone?.();
    } catch (e: any) {
      setError(e?.status ? e.message : passkeyError(e));
    } finally {
      setBusy(false);
    }
  };

  const verify = async (e: FormEvent) => {
    e.preventDefault();
    if (!pinFor) return;
    setBusy(true);
    setError('');
    try {
      await completePasskeyPin(pinFor, pin);
      setPinFor(null);
      onDone?.();
    } catch (err: any) {
      // A wrong PIN lets them try again. Anything else means this sign-in is over: start again with the passkey.
      if (err?.status === 401 && /PIN/.test(err.message || '')) {
        setError(err.message);
        setPin('');
      } else {
        setPinFor(null);
        setError(err?.message || 'That sign-in didn’t work. Please try again.');
      }
    } finally {
      setBusy(false);
    }
  };

  if (pinFor) {
    return (
      <form onSubmit={verify} className={cx('space-y-4', className)} data-testid="passkey-pin">
        <div className="space-y-1.5">
          <label htmlFor="pin" className="flex items-center gap-1.5 text-sm font-medium text-brand-300">
            <ShieldCheck className="h-4 w-4" /> Security PIN
          </label>
          <PinInput value={pin} onChange={setPin} inputRef={pinRef} />
        </div>
        {error && <Alert>{error}</Alert>}
        <Button type="submit" loading={busy} disabled={pin.length !== 6} className="w-full">Verify PIN &amp; sign in</Button>
        <button
          type="button"
          onClick={() => { setPinFor(null); setPin(''); setError(''); }}
          className="inline-flex min-h-11 items-center text-sm text-zinc-400 hover:text-white sm:min-h-9"
        >
          ← Back
        </button>
      </form>
    );
  }

  return (
    <div className={cx('space-y-3', className)}>
      <Button variant={fingerprintOnThisDevice() ? 'primary' : 'secondary'} onClick={go} loading={busy} className="h-12 w-full text-base" data-testid="passkey-signin">
        <Fingerprint className="h-5 w-5" /> {sensor ? 'Sign in with fingerprint' : 'Sign in with a passkey'}
      </Button>
      {error && <Alert>{error}</Alert>}
    </div>
  );
}
