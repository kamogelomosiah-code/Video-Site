import { bump } from '../analytics';
import { Router, type Response } from 'express';
import { db, newId } from '../db';
import { config } from '../config';
import { checkPassword } from '../../shared/password';
import {
  answerProblem, normalizeAnswer, pinProblem, questionText, QUESTIONS_NEEDED, SECURITY_QUESTIONS,
} from '../../shared/pin';
import { createHash } from 'crypto';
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

/** A member's secret is hidden in the hint check the same way for a PIN or a password. */
type SavedQuestion = { id: string; answerHash: string };

/**
 * Three different questions from our list, each with a one-word answer. Returns them ready to store
 * (the answers are hashed like passwords, after capitals, accents and spaces are ignored).
 */
async function buildQuestions(raw: unknown, secret: string): Promise<{ saved: SavedQuestion[] } | { error: string }> {
  if (!Array.isArray(raw) || raw.length !== QUESTIONS_NEEDED) {
    return { error: `Choose ${QUESTIONS_NEEDED} questions and answer each with one word.` };
  }
  const ids = new Set<string>();
  const answers = new Set<string>();
  const saved: SavedQuestion[] = [];
  for (const item of raw) {
    const id = String(item?.id || '');
    if (!SECURITY_QUESTIONS.some((q) => q.id === id) || ids.has(id)) return { error: 'Please pick three different questions.' };
    ids.add(id);
    const problem = answerProblem(String(item?.answer ?? ''));
    if (problem) return { error: `${questionText(id)} ${problem}` };
    const norm = normalizeAnswer(String(item.answer));
    if (answers.has(norm)) return { error: 'Use a different answer for each question.' };
    if (secret && norm === secret) return { error: 'An answer must not be your PIN.' };
    answers.add(norm);
    saved.push({ id, answerHash: await hashPassword(norm) });
  }
  return { saved };
}

/** Whether every saved question was answered correctly. All are checked, so timing says nothing. */
async function answersMatch(saved: SavedQuestion[] | undefined, given: unknown): Promise<boolean> {
  if (!Array.isArray(saved) || saved.length !== QUESTIONS_NEEDED || !Array.isArray(given)) return false;
  let all = true;
  for (const q of saved) {
    const a: any = given.find((g: any) => g?.id === q.id);
    const norm = typeof a?.answer === 'string' && !answerProblem(a.answer) ? normalizeAnswer(a.answer) : '';
    const ok = norm ? await verifyPassword(norm, q.answerHash) : (await verifyPassword('x', q.answerHash), false);
    if (!ok) all = false;
  }
  return all;
}

/** Looks the same for accounts that don't exist: three questions picked from the email, so nobody can tell. */
function standInQuestions(email: string) {
  const seed = process.env.APP_SECRET_KEY || process.env.MONGODB_URI || 'elysian-questions';
  const bytes = createHash('sha256').update(`${seed}|${email.toLowerCase()}`).digest();
  const pool = [...SECURITY_QUESTIONS];
  const out = [];
  for (let i = 0; out.length < QUESTIONS_NEEDED; i++) out.push(pool.splice(bytes[i] % pool.length, 1)[0]);
  return out;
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
  // Only sign-ups that pass the checks below count toward the limit, so typos don't lock anyone out.
  const registerKey = `register:${clientIp(req)}`;
  const wait = lockedFor(registerKey, 10);
  if (wait) return tooMany(res, wait);

  const { name, email, password, pin, questions, role, hint, source } = req.body || {};
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanName = String(name || '').trim();
  if (!cleanName) return res.status(400).json({ error: 'Please enter your name' });
  if (cleanName.length > 80) return res.status(400).json({ error: 'Name is too long' });
  if (!isEmail(cleanEmail)) return res.status(400).json({ error: 'Please enter a valid email address' });
  // New accounts use a 6-digit PIN with three security questions. (A password is still accepted from older pages.)
  const usePin = typeof pin === 'string' && pin !== '';
  let secret: string;
  let savedQuestions: SavedQuestion[] | undefined;
  if (usePin) {
    secret = String(pin);
    const bad = pinProblem(secret);
    if (bad) return res.status(400).json({ error: bad });
    const q = await buildQuestions(questions, secret);
    if ('error' in q) return res.status(400).json({ error: q.error });
    savedQuestions = q.saved;
  } else {
    if (typeof password !== 'string' || password.length > 200) return res.status(400).json({ error: 'Invalid password' });
    const pw = checkPassword(password, { email: cleanEmail, name: cleanName });
    if (!pw.ok) {
      return res.status(400).json({ error: 'Password does not meet security requirements.', passwordFailures: pw.failures });
    }
    secret = password;
  }
  const h = checkHint(hint, secret);
  if ('error' in h) return res.status(400).json({ error: h.error });
  if (cleanEmail === config.admin.email || (await db.findOne('users', { email: cleanEmail }))) {
    return res.status(409).json({ error: 'An account with this email already exists' });
  }
  hit(registerKey, 10, 60 * 60 * 1000);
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
    passwordHash: await hashPassword(secret),
    authKind: usePin ? 'pin' : 'password',
    ...(savedQuestions ? { securityQuestions: savedQuestions } : {}),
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
  // `password` carries whatever secret the account uses: a member's 6-digit PIN, or an older password / the admin's password.
  const { email, password, pin } = req.body || {};
  if (!email || typeof password !== 'string' || !password) {
    return res.status(400).json({ error: 'Enter your email and PIN' });
  }
  const id = String(email).trim().toLowerCase();
  const ipKey = `login-ip:${clientIp(req)}`;
  const idKey = `login-id:${id}`;
  const dayKey = `login-day:${id}`;
  const wait = Math.max(lockedFor(ipKey, 30), lockedFor(idKey, 8), lockedFor(dayKey, 40));
  if (wait) return tooMany(res, wait);

  const user: any = await findByLogin(String(email));
  // A 6-digit PIN has far fewer possibilities than a password, so guesses are also counted per account
  // (whichever way the person is typed: email or username), not only per address typed.
  const userKey = user ? `login-user:${user.id}` : '';
  if (userKey) {
    const w = lockedFor(userKey, 8);
    if (w) return tooMany(res, w);
  }
  const fail = (body: any) => {
    hit(ipKey, 30, 15 * 60 * 1000);
    hit(idKey, 8, 15 * 60 * 1000);
    hit(dayKey, 40, 24 * 60 * 60 * 1000);
    if (userKey) hit(userKey, 8, 15 * 60 * 1000);
    return res.status(401).json(body);
  };

  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    return fail({ error: 'Incorrect email or PIN' });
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
  clearLimit(userKey);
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

// --- Forgot PIN: the hint saved at sign-up, then the person's own security questions ---

/** Members whose PIN can be reset by questions (never admins, never suspended accounts). */
const canResetByQuestions = (u: any) => !!u && !u.disabled && u.role !== 'ADMIN' && Array.isArray(u.securityQuestions) && u.securityQuestions.length === QUESTIONS_NEEDED;

/**
 * The hint for this email (or null) and the three questions to answer. Unknown emails, admins and accounts
 * without questions get the same kind of answer (stand-in questions), and requests are rate limited,
 * so this doesn't become a list of accounts.
 */
authRouter.post('/password-hint', async (req, res) => {
  const target = String(req.body?.email || '').trim();
  if (!target) return res.status(400).json({ error: 'Enter your email' });
  const wait = hit(`hint-ip:${clientIp(req)}`, 30, 60 * 60 * 1000) || hit(`hint-id:${target.toLowerCase()}`, 10, 15 * 60 * 1000);
  if (wait) return tooMany(res, wait);
  const user: any = await findByLogin(target);
  const questions = canResetByQuestions(user)
    ? user.securityQuestions.map((q: SavedQuestion) => ({ id: q.id, text: questionText(q.id) }))
    : standInQuestions(target).map((q) => ({ id: q.id, text: q.text }));
  res.json({ hint: user && !user.disabled && user.hint ? String(user.hint) : null, questions });
});

/**
 * Sets a new PIN when all three answers are right, and signs the person in. Wrong answers are limited:
 * 5 tries per account per hour, whatever is typed, so the answers can't be guessed.
 */
authRouter.post('/pin-reset', async (req, res) => {
  const { email, answers, pin } = req.body || {};
  const target = String(email || '').trim();
  if (!target) return res.status(400).json({ error: 'Enter your email' });
  const bad = pinProblem(String(pin || ''));
  if (bad) return res.status(400).json({ error: bad });
  const idKey = `reset-id:${target.toLowerCase()}`;
  const ipKey = `reset-ip:${clientIp(req)}`;
  const wait = Math.max(lockedFor(idKey, 5), lockedFor(ipKey, 20));
  if (wait) return tooMany(res, wait);

  const user: any = await findByLogin(target);
  const userKey = user ? `reset-user:${user.id}` : '';
  if (userKey) {
    const w = lockedFor(userKey, 5);
    if (w) return tooMany(res, w);
  }
  const ok = canResetByQuestions(user) && (await answersMatch(user.securityQuestions, answers));
  if (!ok) {
    hit(idKey, 5, 60 * 60 * 1000);
    hit(ipKey, 20, 60 * 60 * 1000);
    if (userKey) hit(userKey, 5, 60 * 60 * 1000);
    return res.status(401).json({ error: 'Those answers don’t match. Check the spelling and try again.' });
  }
  if ('error' in checkHint(user.hint, String(pin))) {
    return res.status(400).json({ error: 'Your PIN hint would give this PIN away. Choose a different PIN.' });
  }
  user.passwordHash = await hashPassword(String(pin));
  user.authKind = 'pin';
  await db.put('users', user);
  // Everyone signed in with the old PIN is signed out.
  for (const sess of await db.list('sessions', { userId: user.id })) await deleteSession(sess.token);
  clearLimit(idKey);
  clearLimit(userKey);
  clearLimit(`login-id:${target.toLowerCase()}`);
  clearLimit(`login-user:${user.id}`);
  await logActivity('pin-reset', `PIN reset with security questions: ${user.email}`, user.id);
  res.json({ user: publicUser(user), token: await createSession(user.id) });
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
  const { name, bio, avatarUrl, password, currentPassword, pin, hint, newPin, questions } = req.body || {};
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
  // Members: a new PIN (also switches an older password account to a PIN) and/or new security questions.
  const changingSecret = newPin !== undefined && newPin !== '';
  const changingQuestions = questions !== undefined;
  if (changingSecret || changingQuestions) {
    if (user.role === 'ADMIN') return res.status(403).json({ error: 'Admins use a password and security PIN.' });
    const current: any = await db.findOne('sessions', { token: bearer(req) || '' });
    const freshPasskey = current?.via === 'passkey' && Date.now() - new Date(current.createdAt).getTime() < RECENT_PASSKEY_MS;
    const wait = lockedFor(`profile-secret:${user.id}`, 8);
    if (wait) return tooMany(res, wait);
    if (!freshPasskey && !(await verifyPassword(String(currentPassword || ''), user.passwordHash))) {
      hit(`profile-secret:${user.id}`, 8, 15 * 60 * 1000);
      return res.status(400).json({ error: 'Your current PIN is incorrect' });
    }
    clearLimit(`profile-secret:${user.id}`);
    const secret = changingSecret ? String(newPin) : '';
    if (changingSecret) {
      const bad = pinProblem(secret);
      if (bad) return res.status(400).json({ error: bad });
      if ('error' in checkHint(user.hint, secret)) {
        return res.status(400).json({ error: 'Your hint would give this PIN away. Change the hint too.' });
      }
    }
    if (changingQuestions || (changingSecret && !(Array.isArray(user.securityQuestions) && user.securityQuestions.length))) {
      const q = await buildQuestions(questions, secret);
      if ('error' in q) return res.status(400).json({ error: q.error });
      user.securityQuestions = q.saved;
    }
    if (changingSecret) {
      user.passwordHash = await hashPassword(secret);
      user.authKind = 'pin';
    }
    await db.put('users', user);
    if (changingSecret) {
      const keep = bearer(req);
      for (const sess of await db.list('sessions', { userId: user.id })) if (sess.token !== keep) await deleteSession(sess.token);
    }
    return res.json({ user: publicUser(user) });
  }
  if (password) {
    if (user.role !== 'ADMIN' && user.authKind === 'pin') return res.status(400).json({ error: 'Your account uses a PIN. Choose a new PIN instead.' });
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
