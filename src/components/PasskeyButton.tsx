import { useState } from 'react';
import { Fingerprint } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { passkeyError, passkeysSupported } from '../lib/passkey';
import { Alert, Button, cx } from './ui';

/** "Sign in with a passkey": one tap, then the device confirms it's you. */
export default function PasskeyButton({ onDone, className }: { onDone?: () => void; className?: string }) {
  const { loginWithPasskey } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!passkeysSupported()) return null;
  const go = async () => {
    setBusy(true);
    setError('');
    try {
      await loginWithPasskey();
      onDone?.();
    } catch (e: any) {
      setError(e?.status ? e.message : passkeyError(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={cx('space-y-3', className)}>
      <Button variant="secondary" onClick={go} loading={busy} className="h-12 w-full text-base" data-testid="passkey-signin">
        <Fingerprint className="h-5 w-5" /> Sign in with a passkey
      </Button>
      {error && <Alert>{error}</Alert>}
    </div>
  );
}
