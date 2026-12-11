import type { Request } from 'express';
import { randomUUID } from 'crypto';
import { db, newId } from './db';
import { config } from './config';

/** How long a sign-up, sign-in or "add a passkey" step may wait for the device. */
const CHALLENGE_MS = 10 * 60 * 1000;

export type Kind = 'signup' | 'login' | 'add' | 'pin';

/**
 * Passkeys only work on the site's own address. On the live site that is APP_URL.
 * Locally (no APP_URL) it is whatever address the browser used, such as http://localhost:3000.
 */
export function relyingParty(req: Request, siteName: string) {
  const origin = config.publicUrl || (config.isProd ? '' : String(req.headers.origin || `${req.protocol}://${req.headers.host || ''}`));
  let rpID = '';
  let cleanOrigin = '';
  try {
    const u = new URL(origin);
    rpID = u.hostname;
    cleanOrigin = u.origin;
  } catch {
    /* checked below */
  }
  if (!rpID) throw new Error('Passkeys need the site address. Set APP_URL (for example https://yoursite.com).');
  return { rpName: siteName || 'Site', rpID, origin: cleanOrigin };
}

/** Stores a one-off challenge. `extra` holds what the finishing step needs (a pending account, or the user). */
export async function newChallenge(kind: Kind, challenge: string, extra: Record<string, unknown> = {}): Promise<string> {
  const id = randomUUID();
  await db.put('webauthnChallenges', {
    id,
    kind,
    challenge,
    expiresAt: new Date(Date.now() + CHALLENGE_MS), // a Date, so MongoDB's TTL index can remove old ones
    ...extra,
  });
  return id;
}

/** The stored challenge, if it exists, is for this step and hasn't expired. It stays until finishChallenge(). */
export async function getChallenge(id: unknown, kind: Kind): Promise<any | null> {
  if (typeof id !== 'string' || !id) return null;
  const row: any = await db.get('webauthnChallenges', id);
  if (!row || row.kind !== kind) return null;
  if (new Date(row.expiresAt).getTime() < Date.now()) {
    await db.remove('webauthnChallenges', id);
    return null;
  }
  return row;
}

/** Called once a step has succeeded, so the same challenge can't be used twice. */
export const finishChallenge = (id: string) => db.remove('webauthnChallenges', id);

export const toBase64Url = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');

/** The user's id as the bytes a passkey expects. */
export const userHandle = (userId: string) => new TextEncoder().encode(userId);

export async function listPasskeys(userId: string) {
  const rows: any[] = await db.list('passkeys', { userId });
  return rows
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
    .map(({ id, name, createdAt, lastUsedAt }) => ({ id, name, createdAt, lastUsedAt: lastUsedAt || null }));
}

export async function savePasskey(
  userId: string,
  cred: { id: string; publicKey: Uint8Array; counter: number; transports?: string[] },
  name: string,
) {
  await db.put('passkeys', {
    id: newId(),
    userId,
    credentialId: cred.id,
    publicKey: toBase64Url(cred.publicKey),
    counter: cred.counter,
    transports: cred.transports || [],
    name,
    createdAt: new Date().toISOString(),
    lastUsedAt: null,
  });
}

/** A short label for the list of passkeys, from the browser's user agent. */
export function deviceName(ua: string | undefined): string {
  const s = ua || '';
  if (/iPhone|iPad/.test(s)) return 'iPhone or iPad';
  if (/Android/.test(s)) return 'Android phone';
  if (/Windows/.test(s)) return 'Windows computer';
  if (/Macintosh|Mac OS/.test(s)) return 'Mac';
  if (/Linux/.test(s)) return 'Linux computer';
  return 'This device';
}
