import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { rateLimit } from 'express-rate-limit';
import { db, increment, users } from '../db.js';
import { ApiError, bad } from '../errors.js';
import { check, cleanPhone, password, phone, z } from '../validate.js';
import { createCode, useCode } from '../services/codes.js';
import { findUsers } from '../services/users.js';
import { sendEmail, sendMessage } from '../services/messaging.js';
import { homeOf, makeToken, propertyOf, signedIn } from '../middleware/auth.js';

export const auth = Router();
const slow = (limit) => rateLimit({ windowMs: 15 * 60e3, limit, standardHeaders: true, legacyHeaders: false, skip: () => process.env.NODE_ENV === 'test', message: { error: 'Too many tries. Wait 15 minutes and try again.' } });
const email = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email.'));
const code = z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code.');
const DUMMY = bcrypt.hashSync('not a real password', 10);
const activeUsers = async (kind, value) => (await findUsers(kind, value)).filter((u) => u.active);
const view = (user, property) => ({ id: user.id, role: user.role, name: user.name, phone: user.phone, property: property && { id: property.id, type: property.type, name: property.name } });

// One login can open several accounts. The app opens the only one, or shows them all to choose from.
async function sessions(list) {
  const found = await Promise.all(list.map(async (user) => {
    const property = user.role === 'super' ? null : await homeOf(user);
    if (user.role !== 'super' && !property) return null;
    return property && !property.active ? { user: view(user, property), blocked: true } : { user: view(user, property), token: makeToken(user) };
  }));
  const accounts = found.filter(Boolean);
  if (!accounts.some((a) => a.token)) await propertyOf(list[0]); // says why: blocked, or not linked to a property
  return { accounts };
}

auth.post('/otp', slow(20), async (req, res) => {
  const b = check(z.object({ phone }), req.body);
  const list = await activeUsers('phone', b.phone);
  if (!list.length) throw new ApiError(404, 'This mobile number is not registered. Contact your admin.');
  await sessions(list);
  const otp = await createCode(b.phone, 'login');
  await sendMessage({ channel: 'SMS', phone: b.phone, message: `${otp} is your SpicySpace OTP. It works for 5 minutes. Do not share it.`, kind: 'otp' });
  res.json({ ok: true, resendAfter: 30 });
});

auth.post('/otp/verify', slow(40), async (req, res) => {
  const b = check(z.object({ phone, code }), req.body);
  await useCode(b.phone, 'login', b.code);
  const list = await activeUsers('phone', b.phone);
  if (!list.length) throw new ApiError(401, 'This login is no longer active.');
  res.json(await sessions(list));
});

// Works with an email or a mobile number. Only the accounts that have this password are opened.
auth.post('/login', slow(20), async (req, res) => {
  const b = check(z.object({ login: z.string().trim().min(1, 'Enter your email or mobile number.').max(160), password: z.string().min(1, 'Enter your password.').max(72) }), req.body);
  const list = b.login.includes('@') ? await activeUsers('email', b.login.toLowerCase()) : await activeUsers('phone', cleanPhone(b.login));
  const tries = list.length ? list : [{ password_hash: null }];
  const right = await Promise.all(tries.map(async (u) => (await bcrypt.compare(b.password, u.password_hash || DUMMY)) && !!u.password_hash));
  const mine = list.filter((_, i) => right[i]);
  if (!mine.length) throw new ApiError(401, 'The email, mobile number or password is wrong.');
  res.json(await sessions(mine));
});

// Gives the same answer whether or not the email exists, so nobody can test who has an account.
auth.post('/forgot', slow(10), async (req, res) => {
  const b = check(z.object({ email }), req.body);
  if ((await activeUsers('email', b.email)).length) {
    const otp = await createCode(b.email, 'reset');
    await sendEmail({ to: b.email, subject: 'Your SpicySpace password reset code', text: `${otp} is your code. It works for 5 minutes. If you did not ask for it, ignore this email.` });
  }
  res.json({ ok: true });
});

auth.post('/reset', slow(20), async (req, res) => {
  const b = check(z.object({ email, code, password }), req.body);
  await useCode(b.email, 'reset', b.code);
  const list = await activeUsers('email', b.email);
  if (!list.length) throw bad('This login is no longer active.');
  // Every account with this email gets the new password.
  const change = { password_hash: await bcrypt.hash(b.password, 10), token_version: increment(1) };
  const batch = db.batch();
  list.forEach((u) => batch.update(users.doc(String(u.id)), change));
  await batch.commit();
  res.json({ ok: true });
});

auth.get('/me', signedIn, async (req, res) => res.json({ user: view(req.user, await propertyOf(req.user)) }));
