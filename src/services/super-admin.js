// Creates the super admin from the SUPER_ADMIN_ settings in .env each time the server starts.
// Firestore gets only a bcrypt hash, which cannot be turned back into the password.
import bcrypt from 'bcryptjs';
import { config } from '../config.js';
import { db, loginRef, rows, users } from '../db.js';
import { check, optionalEmail, password as passwordRule, phone as phoneRule, text, z } from '../validate.js';
import { addUser, findUser, loginTaken } from './users.js';

const SAMPLE = { email: 'super@example.com', phone: '1234500000' };
const rule = z.object({
  name: text('SUPER_ADMIN_NAME', 80),
  email: optionalEmail.refine(Boolean, 'SUPER_ADMIN_EMAIL is missing.'),
  password: z.string().min(1, 'SUPER_ADMIN_PASSWORD is missing.').pipe(passwordRule),
  phone: z.string().transform((v) => v.trim() || null).pipe(phoneRule.nullable()),
});

export async function setUpSuperAdmin(settings = config.superAdmin) {
  if (!settings.email && !settings.password) return null;
  const { name, email, password, phone } = check(rule, settings);
  const hash = await bcrypt.hash(password, 10);

  return db.runTransaction(async (t) => {
    // The one made from .env before, or the account with this email, or the sample super admin,
    // whose password is public and so must not stay.
    const before = rows(await t.get(users.where('from_env', '==', true).limit(1)))[0]
      ?? (await findUser('email', email, t)) ?? (await findUser('email', SAMPLE.email, t));
    const owners = [await loginTaken('email', email, t), await loginTaken('phone', phone, t)];
    if ((before && before.role !== 'super') || owners.some((id) => id && id !== before?.id)) throw new Error('The email or mobile number of the super admin in .env already belongs to another login.');

    if (!before) {
      addUser(t, { role: 'super', name, email, phone, password_hash: hash, env_password_hash: hash, from_env: true });
      return 'created';
    }
    const wasSample = before.email === SAMPLE.email && !before.from_env;
    const now = { name, email, phone: phone ?? (wasSample && before.phone === SAMPLE.phone ? null : before.phone) };
    const change = Object.fromEntries(Object.entries(now).filter(([key, value]) => value !== before[key]));
    // Change the password only when .env has a new one. A password reset in the app is kept.
    if (!before.env_password_hash || !(await bcrypt.compare(password, before.env_password_hash))) Object.assign(change, { password_hash: hash, env_password_hash: hash, token_version: before.token_version + 1 });
    if (!Object.keys(change).length) return 'unchanged';

    for (const kind of ['email', 'phone']) {
      if (!(kind in change)) continue;
      if (before[kind]) t.delete(loginRef(kind, before[kind]));
      if (change[kind]) t.create(loginRef(kind, change[kind]), { user_id: before.id });
    }
    t.update(users.doc(String(before.id)), { ...change, active: true, from_env: true });
    return 'updated';
  });
}
