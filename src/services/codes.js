// One-time codes. Only a keyed hash is stored, so the database never holds a usable code.
import crypto from 'node:crypto';
import { config } from '../config.js';
import { codes, db } from '../db.js';
import { ApiError, bad } from '../errors.js';

export const LIFETIME = 5 * 60e3;
export const RESEND_AFTER = 30e3;
const MAX_TRIES = 5;
const MAX_PER_HOUR = 6;
const hash = (target, purpose, code) => crypto.createHmac('sha256', config.jwtSecret).update(`${purpose}:${target}:${code}`).digest('hex');
const refFor = (target, purpose) => codes.doc(`${purpose}:${encodeURIComponent(target)}`);

export async function createCode(target, purpose) {
  const ref = refFor(target, purpose);
  const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
  await db.runTransaction(async (t) => {
    const now = Date.now();
    const sent = ((await t.get(ref)).data()?.sent ?? []).filter((ms) => ms > now - 3600e3);
    if (sent.length && now - sent.at(-1) < RESEND_AFTER) throw new ApiError(429, 'Wait a few seconds before asking for another code.');
    if (sent.length >= MAX_PER_HOUR) throw new ApiError(429, 'Too many codes were sent. Try again in an hour.');
    t.set(ref, { hash: hash(target, purpose, code), attempts: 0, created_ms: now, sent: [...sent, now] });
  });
  return code;
}

export async function useCode(target, purpose, code) {
  const ref = refFor(target, purpose);
  // A wrong try must be saved, so the problem is returned here and thrown afterwards.
  const problem = await db.runTransaction(async (t) => {
    const saved = (await t.get(ref)).data();
    if (!saved?.hash || Date.now() - saved.created_ms > LIFETIME) return 'This code has expired. Ask for a new one.';
    if (saved.attempts >= MAX_TRIES) return 'Too many wrong tries. Ask for a new code.';
    if (crypto.timingSafeEqual(Buffer.from(saved.hash), Buffer.from(hash(target, purpose, code)))) { t.update(ref, { hash: null }); return null; }
    t.update(ref, { attempts: saved.attempts + 1 });
    return 'This code is wrong. Check it and try again.';
  });
  if (problem) throw bad(problem);
}
