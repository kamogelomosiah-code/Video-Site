import { useEffect, useState } from 'react';
import { Fingerprint } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { addPasskeyOnThisDevice, fingerprintAvailable, passkeyError, putOffFingerprintOffer, rememberFingerprint, shouldOfferFingerprint } from '../lib/passkey';
import { Alert, Button, Modal, useToast } from './ui';

/**
 * Right after someone signs in with their PIN, offers to turn on fingerprint sign-in for this phone or computer.
 * One tap saves it. "Not now" asks again in a week; "Don't ask again" never does.
 */
export default function FingerprintOffer() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!user || !shouldOfferFingerprint()) return;
    let live = true;
    fingerprintAvailable().then((ok) => {
      if (live && ok && shouldOfferFingerprint()) setOpen(true);
    });
    return () => { live = false; };
  }, [user]);

  if (!user) return null;

  const later = (forever: boolean) => {
    putOffFingerprintOffer(forever);
    setOpen(false);
  };
  const turnOn = async () => {
    setBusy(true);
    setError('');
    try {
      await addPasskeyOnThisDevice();
      putOffFingerprintOffer(true);
      setOpen(false);
      toast('Fingerprint sign-in is on for this device');
    } catch (e: any) {
      // A fingerprint already saved here is fine: it is just not remembered yet.
      if (e?.name === 'InvalidStateError') {
        rememberFingerprint();
        putOffFingerprintOffer(true);
        setOpen(false);
        toast('Fingerprint sign-in is already on for this device');
      } else {
        setError(e?.status ? e.message : passkeyError(e));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={() => later(false)} title="Sign in faster">
      <div className="space-y-5" data-testid="fingerprint-offer">
        <div className="flex gap-3">
          <Fingerprint className="mt-0.5 h-8 w-8 shrink-0 text-brand-300" />
          <p className="text-sm text-zinc-300">
            Next time, touch your fingerprint to sign in. No PIN to type. It works only on this device, and your fingerprint never leaves it.
          </p>
        </div>
        {error && <Alert>{error}</Alert>}
        <Button onClick={turnOn} loading={busy} className="h-12 w-full text-base" data-testid="fingerprint-on">
          <Fingerprint className="h-5 w-5" /> Turn on fingerprint sign-in
        </Button>
        <div className="flex flex-col gap-1 sm:flex-row sm:justify-between">
          <button type="button" onClick={() => later(false)} className="inline-flex min-h-11 items-center justify-center text-sm text-zinc-300 hover:text-white" data-testid="fingerprint-later">Not now</button>
          <button type="button" onClick={() => later(true)} className="inline-flex min-h-11 items-center justify-center text-sm text-zinc-500 hover:text-zinc-300">Don’t ask again</button>
        </div>
      </div>
    </Modal>
  );
}
