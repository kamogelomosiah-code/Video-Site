import { browserSupportsWebAuthn, startAuthentication, startRegistration } from '@simplewebauthn/browser';
import type { User } from '../../shared/types';
import { api } from './api';

/** Whether this browser can create and use passkeys at all. */
export const passkeysSupported = () => typeof window !== 'undefined' && browserSupportsWebAuthn();

/** The browser's passkey prompt failed or was cancelled. Say what happened in plain words. */
export function passkeyError(e: unknown): string {
  const name = (e as any)?.name;
  if (name === 'NotAllowedError') return 'The passkey prompt was cancelled or timed out. Please try again.';
  if (name === 'InvalidStateError') return 'A passkey for this site is already saved on this device. Sign in with it instead.';
  if (name === 'NotSupportedError') return 'This browser can’t use passkeys. Try a recent Chrome, Edge, Safari or Firefox.';
  return (e as any)?.message || 'Something went wrong with the passkey. Please try again.';
}

/** Creates a passkey on this device for the given options (from the server), and returns the browser's answer. */
export const createPasskey = (optionsJSON: any) => startRegistration({ optionsJSON });

/** A passkey sign-in either gives the session, or (for an admin with a PIN) asks for the PIN first. */
export type PasskeySignIn = { user: User; token: string } | { requiresPin: true; challengeId: string };

/** Signs in with a passkey saved on this device. No account name is needed. */
export async function signInWithPasskey(): Promise<PasskeySignIn> {
  const start = await api.post<{ challengeId: string; options: any }>('/auth/passkey/start');
  const response = await startAuthentication({ optionsJSON: start.options });
  return api.post<PasskeySignIn>('/auth/passkey/finish', { challengeId: start.challengeId, response });
}

/** The admin's PIN, after a passkey sign-in that asked for it. */
export const verifyPasskeyPin = (challengeId: string, pin: string) =>
  api.post<{ user: User; token: string }>('/auth/passkey/pin', { challengeId, pin });

export type Passkey = { id: string; name: string; createdAt: string; lastUsedAt: string | null };

/** Saves a passkey (fingerprint, face or screen lock) for the signed-in account on this device. */
export async function addPasskeyOnThisDevice(): Promise<Passkey[]> {
  const start = await api.post<{ challengeId: string; options: any }>('/auth/passkeys/start');
  const response = await createPasskey(start.options);
  const r = await api.post<{ passkeys: Passkey[] }>('/auth/passkeys/finish', { challengeId: start.challengeId, response });
  rememberFingerprint();
  return r.passkeys;
}

// --- Fingerprint sign-in on this device: what it can do, whether it is set up, and when to offer it ---

const DEVICE_KEY = 'elysian_fp'; // "1": fingerprint sign-in is set up on this device
const OFFER_KEY = 'elysian_fp_offer'; // "never", or the time of the last "Not now"
const JUST_SIGNED_IN = 'elysian_fp_pending'; // set when someone signs in with a password (this tab only)
const SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;

const read = (store: 'local' | 'session', key: string) => {
  try {
    return (store === 'local' ? localStorage : sessionStorage).getItem(key);
  } catch {
    return null;
  }
};
const write = (store: 'local' | 'session', key: string, value: string | null) => {
  try {
    const s = store === 'local' ? localStorage : sessionStorage;
    if (value === null) s.removeItem(key);
    else s.setItem(key, value);
  } catch {
    /* private mode: nothing is remembered */
  }
};

/** True when this device has a fingerprint, face or screen-lock sensor the browser can use. */
export async function fingerprintAvailable(): Promise<boolean> {
  try {
    return passkeysSupported() && !!(await window.PublicKeyCredential?.isUserVerifyingPlatformAuthenticatorAvailable?.());
  } catch {
    return false;
  }
}

export const fingerprintOnThisDevice = () => read('local', DEVICE_KEY) === '1';
export const rememberFingerprint = () => write('local', DEVICE_KEY, '1');
/** Called after a password sign-in or sign-up, so the "turn on fingerprint" offer can show once. */
export const markJustSignedIn = () => write('session', JUST_SIGNED_IN, '1');
export const clearJustSignedIn = () => write('session', JUST_SIGNED_IN, null);

/** Show the offer only straight after a password sign-in, on a device without it set up, and not if put off. */
export function shouldOfferFingerprint(): boolean {
  if (read('session', JUST_SIGNED_IN) !== '1' || fingerprintOnThisDevice()) return false;
  const off = read('local', OFFER_KEY);
  if (off === 'never') return false;
  return !(off && Date.now() - Number(off) < SNOOZE_MS);
}
export const putOffFingerprintOffer = (forever: boolean) => {
  clearJustSignedIn();
  write('local', OFFER_KEY, forever ? 'never' : String(Date.now()));
};
