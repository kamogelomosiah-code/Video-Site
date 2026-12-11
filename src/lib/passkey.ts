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
