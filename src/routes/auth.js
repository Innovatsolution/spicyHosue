import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { rateLimit } from 'express-rate-limit';
import { increment, users } from '../db.js';
import { ApiError, bad } from '../errors.js';
import { check, password, phone, z } from '../validate.js';
import { createCode, useCode } from '../services/codes.js';
import { findUser } from '../services/users.js';
import { sendEmail, sendMessage } from '../services/messaging.js';
import { makeToken, propertyOf, signedIn } from '../middleware/auth.js';

export const auth = Router();
const slow = (limit) => rateLimit({ windowMs: 15 * 60e3, limit, standardHeaders: true, legacyHeaders: false, skip: () => process.env.NODE_ENV === 'test', message: { error: 'Too many tries. Wait 15 minutes and try again.' } });
const email = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email.'));
const code = z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code.');
const DUMMY = bcrypt.hashSync('not a real password', 10);
const activeUser = async (kind, value) => { const user = await findUser(kind, value); return user?.active ? user : null; };

async function profile(user) {
  const property = await propertyOf(user);
  return { id: user.id, role: user.role, name: user.name, phone: user.phone, property: property && { id: property.id, type: property.type, name: property.name } };
}
const session = async (user) => ({ user: await profile(user), token: makeToken(user) });

auth.post('/otp', slow(20), async (req, res) => {
  const b = check(z.object({ phone }), req.body);
  const user = await activeUser('phone', b.phone);
  if (!user) throw new ApiError(404, 'This mobile number is not registered. Contact your admin.');
  await propertyOf(user);
  const otp = await createCode(b.phone, 'login');
  await sendMessage({ channel: 'SMS', phone: b.phone, message: `${otp} is your SpicySpace OTP. It works for 5 minutes. Do not share it.`, kind: 'otp' });
  res.json({ ok: true, resendAfter: 30 });
});

auth.post('/otp/verify', slow(40), async (req, res) => {
  const b = check(z.object({ phone, code }), req.body);
  await useCode(b.phone, 'login', b.code);
  const user = await activeUser('phone', b.phone);
  if (!user) throw new ApiError(401, 'This login is no longer active.');
  res.json(await session(user));
});

auth.post('/login', slow(20), async (req, res) => {
  const b = check(z.object({ email, password: z.string().min(1, 'Enter your password.').max(72) }), req.body);
  const user = await activeUser('email', b.email);
  const ok = await bcrypt.compare(b.password, user?.password_hash || DUMMY);
  if (!user?.password_hash || !ok) throw new ApiError(401, 'The email or password is wrong.');
  res.json(await session(user));
});

// Gives the same answer whether or not the email exists, so nobody can test who has an account.
auth.post('/forgot', slow(10), async (req, res) => {
  const b = check(z.object({ email }), req.body);
  if (await activeUser('email', b.email)) {
    const otp = await createCode(b.email, 'reset');
    await sendEmail({ to: b.email, subject: 'Your SpicySpace password reset code', text: `${otp} is your code. It works for 5 minutes. If you did not ask for it, ignore this email.` });
  }
  res.json({ ok: true });
});

auth.post('/reset', slow(20), async (req, res) => {
  const b = check(z.object({ email, code, password }), req.body);
  await useCode(b.email, 'reset', b.code);
  const user = await activeUser('email', b.email);
  if (!user) throw bad('This login is no longer active.');
  await users.doc(String(user.id)).update({ password_hash: await bcrypt.hash(b.password, 10), token_version: increment(1) });
  res.json({ ok: true });
});

auth.get('/me', signedIn, async (req, res) => res.json({ user: await profile(req.user) }));
