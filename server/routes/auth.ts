import { bump } from '../analytics';
import { Router, type Response } from 'express';
import { db, newId } from '../db';
import { config } from '../config';
import { checkPassword } from '../../shared/password';
import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { getSettings } from './public';
import {
  hashPassword, verifyPassword, createSession, deleteSession, bearer, publicUser, requireUser,
  hit, lockedFor, clearLimit, tooMany, clientIp, isEmail, logActivity,
} from '../auth';
import {
  relyingParty, newChallenge, getChallenge, finishChallenge, listPasskeys, savePasskey, deviceName, userHandle,
} from '../passkeys';

export const authRouter = Router();

type Rp = ReturnType<typeof relyingParty>;

/** Passkeys are created on the device and must be verified by it (fingerprint, face or device PIN). */
const PASSKEY_SELECTION = { residentKey: 'required', userVerification: 'required' } as const;
const HINT_MAX = 120;
/** After signing in with a passkey, a new password can be set without typing the old one (for 15 minutes). */
const RECENT_PASSKEY_MS = 15 * 60 * 1000;

async function findByLogin(identifier: string) {
  const raw = identifier.trim();
  const lower = raw.toLowerCase();
  return (
    (await db.findOne('users', { email: lower })) ||
    (await db.findOne('users', { email: raw })) ||
    (await db.findOne('users', { username: lower })) ||
    (await db.findOne('users', { username: raw }))
  );
}

/** The password hint is optional. It must not give the password away. */
function checkHint(raw: unknown, password = ''): { hint: string } | { error: string } {
  const hint = String(raw ?? '').trim();
  if (hint.length > HINT_MAX) return { error: `Keep the hint under ${HINT_MAX} characters.` };
  if (hint && password && hint.toLowerCase().includes(password.toLowerCase())) {
    return { error: 'Your hint must not contain your password.' };
  }
  return { hint };
}

const noPasskeys = (res: Response, e: unknown) => res.status(503).json({ error: (e as Error).message });

/** The saved credential if the browser's passkey checks out for this challenge, otherwise null. */
async function checkNewPasskey(response: unknown, challenge: string, rp: Rp) {
  try {
    const v = await verifyRegistrationResponse({
      response: response as any,
      expectedChallenge: challenge,
      expectedOrigin: rp.origin,
      expectedRPID: rp.rpID,
    });
    return v.verified ? v.registrationInfo.credential : null;
  } catch {
    return null;
  }
}

// --- Sign-up: the account is created only after a passkey is saved on this device ---

authRouter.post('/register', async (req, res) => {
  const settings = await db.getSettings();
  if (settings.allowRegistration === false) {
    return res.status(403).json({ error: 'New sign-ups are currently closed.' });
  }
  const wait = hit(`register:${clientIp(req)}`, 10, 60 * 60 * 1000);
  if (wait) return tooMany(res, wait);

  const { name, email, password, role, hint, source } = req.body || {};
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanName = String(name || '').trim();
  if (!cleanName) return res.status(400).json({ error: 'Please enter your name' });
  if (cleanName.length > 80) return res.status(400).json({ error: 'Name is too long' });
  if (!isEmail(cleanEmail)) return res.status(400).json({ error: 'Please enter a valid email address' });
  if (typeof password !== 'string' || password.length > 200) return res.status(400).json({ error: 'Invalid password' });
  const pw = checkPassword(password, { email: cleanEmail, name: cleanName });
  if (!pw.ok) {
    return res.status(400).json({ error: 'Password does not meet security requirements.', passwordFailures: pw.failures });
  }
  const h = checkHint(hint, password);
  if ('error' in h) return res.status(400).json({ error: h.error });
  if (cleanEmail === config.admin.email || (await db.findOne('users', { email: cleanEmail }))) {
    return res.status(409).json({ error: 'An account with this email already exists' });
  }
  const user = {
    id: newId(),
    name: cleanName,
    email: cleanEmail,
    username: cleanEmail,
    role: role === 'CREATOR' ? 'CREATOR' : 'CONSUMER', // public sign-up can never create admins
    verified: false,
    avatarUrl: '',
    bio: '',
    hint: h.hint,
    passwordHash: await hashPassword(password),
    createdAt: new Date().toISOString(),
  };
  // A passkey is a bonus, not a requirement: without one the account is created straight away.
  let rp: Rp | null = null;
  if (req.body?.passkey !== false) {
    try {
      rp = relyingParty(req, (await getSettings()).siteName);
    } catch {
      rp = null;
    }
  }
  if (!rp) {
    await db.put('users', user);
    await logActivity('signup', `New ${user.role.toLowerCase()} account: ${user.email}`, user.id);
    bump({ signups: 1, signupsGate: source === 'gate' ? 1 : 0 });
    return res.status(201).json({ user: publicUser(user), token: await createSession(user.id) });
  }
  const options = await generateRegistrationOptions({
    rpName: rp.rpName,
    rpID: rp.rpID,
    userName: cleanEmail,
    userID: userHandle(user.id),
    userDisplayName: cleanName,
    attestationType: 'none',
    authenticatorSelection: PASSKEY_SELECTION,
  });
  const challengeId = await newChallenge('signup', options.challenge, { user, source: source === 'gate' ? 'gate' : '' });
  res.json({ challengeId, options });
});

authRouter.post('/register/finish', async (req, res) => {
  const row: any = await getChallenge(req.body?.challengeId, 'signup');
  if (!row) return res.status(400).json({ error: 'That sign-up took too long. Please start again.' });
  let rp: Rp;
  try {
    rp = relyingParty(req, (await getSettings()).siteName);
  } catch (e) {
    return noPasskeys(res, e);
  }
  const cred = await checkNewPasskey(req.body?.response, row.challenge, rp);
  if (!cred) return res.status(400).json({ error: 'We could not save a passkey on this device. Please try again.' });

  const user = row.user;
  if (await db.findOne('users', { email: user.email })) {
    await finishChallenge(row.id);
    return res.status(409).json({ error: 'An account with this email already exists' });
  }
  await db.put('users', user);
  await savePasskey(user.id, cred, deviceName(req.headers['user-agent']));
  await finishChallenge(row.id);
  await logActivity('signup', `New ${user.role.toLowerCase()} account: ${user.email}`, user.id);
  bump({ signups: 1, signupsGate: row.source === 'gate' ? 1 : 0 });
  res.status(201).json({ user: publicUser(user), token: await createSession(user.id) });
});

// --- Sign-in with a password (admins also need their PIN) ---

authRouter.post('/login', async (req, res) => {
  const { email, password, pin } = req.body || {};
  if (!email || typeof password !== 'string' || !password) {
    return res.status(400).json({ error: 'Enter your email/username and password' });
  }
  const id = String(email).trim().toLowerCase();
  const ipKey = `login-ip:${clientIp(req)}`;
  const idKey = `login-id:${id}`;
  const wait = Math.max(lockedFor(ipKey, 30), lockedFor(idKey, 8));
  if (wait) return tooMany(res, wait);
  const fail = (body: any) => {
    hit(ipKey, 30, 15 * 60 * 1000);
    hit(idKey, 8, 15 * 60 * 1000);
    return res.status(401).json(body);
  };

  const user: any = await findByLogin(String(email));
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    return fail({ error: 'Incorrect email/username or password' });
  }
  if (user.role === 'ADMIN' && user.pin) {
    // Asking for the PIN is a normal step, not a failed attempt.
    if (!pin) return res.status(401).json({ error: 'Enter your 6-digit security PIN', requiresPin: true });
    // Limit PIN guesses per account, so switching between email and username doesn't add tries.
    const pinKey = `login-pin:${user.id}`;
    const pinWait = lockedFor(pinKey, 5);
    if (pinWait) return tooMany(res, pinWait);
    if (String(pin).trim() !== String(user.pin)) {
      hit(pinKey, 5, 15 * 60 * 1000);
      return fail({ error: 'Incorrect PIN', requiresPin: true });
    }
    clearLimit(pinKey);
  }
  if (user.disabled) return res.status(403).json({ error: 'This account has been suspended.' });
  clearLimit(idKey);
  res.json({ user: publicUser(user), token: await createSession(user.id) });
});

// --- Sign-in with a passkey: no password, no typing. The passkey on the device says who it is. ---

authRouter.post('/passkey/start', async (req, res) => {
  const wait = hit(`passkey-ip:${clientIp(req)}`, 60, 15 * 60 * 1000);
  if (wait) return tooMany(res, wait);
  let rp: Rp;
  try {
    rp = relyingParty(req, (await getSettings()).siteName);
  } catch (e) {
    return noPasskeys(res, e);
  }
  // No account is named here: the device offers the passkeys saved for this site.
  const options = await generateAuthenticationOptions({ rpID: rp.rpID, userVerification: 'required' });
  const challengeId = await newChallenge('login', options.challenge);
  res.json({ challengeId, options });
});

authRouter.post('/passkey/finish', async (req, res) => {
  const wait = hit(`passkey-ip:${clientIp(req)}`, 60, 15 * 60 * 1000);
  if (wait) return tooMany(res, wait);
  const row: any = await getChallenge(req.body?.challengeId, 'login');
  if (!row) return res.status(400).json({ error: 'That sign-in took too long. Please try again.' });
  let rp: Rp;
  try {
    rp = relyingParty(req, (await getSettings()).siteName);
  } catch (e) {
    return noPasskeys(res, e);
  }
  const response = req.body?.response;
  const pk: any = typeof response?.id === 'string' ? await db.findOne('passkeys', { credentialId: response.id }) : null;
  const user: any = pk ? await db.get('users', pk.userId) : null;
  if (!pk || !user || user.disabled) {
    return res.status(401).json({ error: 'That passkey isn’t set up for an account on this site.' });
  }

  let verified: any = null;
  try {
    verified = await verifyAuthenticationResponse({
      response,
      expectedChallenge: row.challenge,
      expectedOrigin: rp.origin,
      expectedRPID: rp.rpID,
      credential: {
        id: pk.credentialId,
        publicKey: Buffer.from(pk.publicKey, 'base64url'),
        counter: pk.counter,
        transports: pk.transports,
      },
    });
  } catch {
    verified = null;
  }
  if (!verified?.verified) return res.status(401).json({ error: 'The passkey wasn’t accepted. Please try again.' });
  await db.put('passkeys', { ...pk, counter: verified.authenticationInfo.newCounter, lastUsedAt: new Date().toISOString() });
  await finishChallenge(row.id);
  // An admin with a PIN also enters it after the passkey, the same as after a password.
  if (user.role === 'ADMIN' && user.pin) {
    const pinChallenge = await newChallenge('pin', '', { userId: user.id });
    return res.json({ requiresPin: true, challengeId: pinChallenge });
  }
  res.json({ user: publicUser(user), token: await createSession(user.id, 'passkey') });
});

// --- The admin's PIN after a passkey sign-in (checked the same way, with the same limits, as after a password) ---

authRouter.post('/passkey/pin', async (req, res) => {
  const wait = hit(`passkey-ip:${clientIp(req)}`, 60, 15 * 60 * 1000);
  if (wait) return tooMany(res, wait);
  const row: any = await getChallenge(req.body?.challengeId, 'pin');
  if (!row) return res.status(400).json({ error: 'That sign-in took too long. Please sign in with your passkey again.' });
  const user: any = await db.get('users', row.userId);
  if (!user || user.role !== 'ADMIN' || user.disabled || !user.pin) {
    await finishChallenge(row.id);
    return res.status(401).json({ error: 'That sign-in can’t be completed. Please sign in again.' });
  }
  const pinKey = `login-pin:${user.id}`;
  const pinWait = lockedFor(pinKey, 5);
  if (pinWait) return tooMany(res, pinWait);
  if (String(req.body?.pin ?? '').trim() !== String(user.pin)) {
    hit(pinKey, 5, 15 * 60 * 1000);
    return res.status(401).json({ error: 'Incorrect PIN', requiresPin: true });
  }
  clearLimit(pinKey);
  await finishChallenge(row.id);
  res.json({ user: publicUser(user), token: await createSession(user.id, 'passkey') });
});

// --- Passkeys on the signed-in account (for adding a second device, or replacing one) ---

authRouter.get('/passkeys', requireUser, async (req, res) => {
  res.json({ passkeys: await listPasskeys((req as any).user.id) });
});

authRouter.post('/passkeys/start', requireUser, async (req, res) => {
  const user = (req as any).user;
  let rp: Rp;
  try {
    rp = relyingParty(req, (await getSettings()).siteName);
  } catch (e) {
    return noPasskeys(res, e);
  }
  const existing: any[] = await db.list('passkeys', { userId: user.id });
  const options = await generateRegistrationOptions({
    rpName: rp.rpName,
    rpID: rp.rpID,
    userName: user.email || user.username || user.id,
    userID: userHandle(user.id),
    userDisplayName: user.name,
    attestationType: 'none',
    excludeCredentials: existing.map((p) => ({ id: p.credentialId, transports: p.transports })),
    authenticatorSelection: PASSKEY_SELECTION,
  });
  const challengeId = await newChallenge('add', options.challenge, { userId: user.id });
  res.json({ challengeId, options });
});

authRouter.post('/passkeys/finish', requireUser, async (req, res) => {
  const user = (req as any).user;
  const row: any = await getChallenge(req.body?.challengeId, 'add');
  if (!row || row.userId !== user.id) return res.status(400).json({ error: 'That took too long. Please try again.' });
  let rp: Rp;
  try {
    rp = relyingParty(req, (await getSettings()).siteName);
  } catch (e) {
    return noPasskeys(res, e);
  }
  const cred = await checkNewPasskey(req.body?.response, row.challenge, rp);
  if (!cred) return res.status(400).json({ error: 'We could not save that passkey. Please try again.' });
  await savePasskey(user.id, cred, deviceName(req.headers['user-agent']));
  await finishChallenge(row.id);
  await logActivity('update', `Added a passkey for ${user.email || user.username}`, user.id);
  res.status(201).json({ passkeys: await listPasskeys(user.id) });
});

authRouter.delete('/passkeys/:id', requireUser, async (req, res) => {
  const user = (req as any).user;
  const mine: any[] = await db.list('passkeys', { userId: user.id });
  const target = mine.find((p) => p.id === req.params.id);
  if (!target) return res.status(404).json({ error: 'Passkey not found' });
  if (mine.length <= 1) return res.status(400).json({ error: 'Keep at least one passkey, so you can always sign in.' });
  await db.remove('passkeys', target.id);
  await logActivity('update', `Removed a passkey for ${user.email || user.username}`, user.id);
  res.json({ passkeys: await listPasskeys(user.id) });
});

// --- Forgot password: show the hint saved at sign-up (then sign in with a passkey) ---

/**
 * Returns the hint for this email, or null. Unknown emails and accounts without a hint get the same answer,
 * and requests are rate limited, so this doesn't become a list of accounts.
 */
authRouter.post('/password-hint', async (req, res) => {
  const target = String(req.body?.email || '').trim();
  if (!target) return res.status(400).json({ error: 'Enter your email' });
  const wait = hit(`hint-ip:${clientIp(req)}`, 30, 60 * 60 * 1000) || hit(`hint-id:${target.toLowerCase()}`, 10, 15 * 60 * 1000);
  if (wait) return tooMany(res, wait);
  const user: any = await findByLogin(target);
  res.json({ hint: user && !user.disabled && user.hint ? String(user.hint) : null });
});

authRouter.post('/logout', async (req, res) => {
  const token = bearer(req);
  if (token) await deleteSession(token);
  res.json({ ok: true });
});

authRouter.get('/session', async (req, res) => {
  res.json({ user: publicUser((req as any).user) });
});

authRouter.put('/profile', requireUser, async (req, res) => {
  const user = (req as any).user;
  const { name, bio, avatarUrl, password, currentPassword, pin, hint } = req.body || {};
  if (name !== undefined) {
    const n = String(name).trim();
    if (!n || n.length > 80) return res.status(400).json({ error: 'Please enter a valid name' });
    user.name = n;
  }
  if (bio !== undefined) user.bio = String(bio).slice(0, 1000);
  if (avatarUrl !== undefined) user.avatarUrl = String(avatarUrl).slice(0, 2000);
  if (hint !== undefined) {
    const h = checkHint(hint, typeof password === 'string' ? password : '');
    if ('error' in h) return res.status(400).json({ error: h.error });
    user.hint = h.hint;
  }
  if (password) {
    const current: any = await db.findOne('sessions', { token: bearer(req) || '' });
    const freshPasskey = current?.via === 'passkey' && Date.now() - new Date(current.createdAt).getTime() < RECENT_PASSKEY_MS;
    if (!freshPasskey && !(await verifyPassword(String(currentPassword || ''), user.passwordHash))) {
      return res.status(400).json({ error: 'Your current password is incorrect' });
    }
    const pw = checkPassword(String(password), { email: user.email, name: user.name });
    if (!pw.ok) return res.status(400).json({ error: 'Password does not meet security requirements.', passwordFailures: pw.failures });
    if ('error' in checkHint(user.hint, String(password))) {
      return res.status(400).json({ error: 'Your hint would give this new password away. Change the hint too.' });
    }
    user.passwordHash = await hashPassword(String(password));
  }
  if (pin !== undefined && pin !== '') {
    if (user.role !== 'ADMIN') return res.status(403).json({ error: 'Only admins have a PIN' });
    if (!/^\d{6}$/.test(String(pin))) return res.status(400).json({ error: 'PIN must be exactly 6 digits' });
    if (!(await verifyPassword(String(currentPassword || ''), user.passwordHash))) {
      return res.status(400).json({ error: 'Your current password is incorrect' });
    }
    user.pin = String(pin);
  }
  await db.put('users', user);
  if (password) {
    // Sign out other devices, keep this one.
    const current = bearer(req);
    for (const s of await db.list('sessions', { userId: user.id })) {
      if (s.token !== current) await deleteSession(s.token);
    }
  }
  res.json({ user: publicUser(user) });
});
