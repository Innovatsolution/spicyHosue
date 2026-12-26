// Creates your own super admin:  npm run create-super -- "Your name" 9XXXXXXXXX you@example.com
// The password is read from the SUPER_PASSWORD setting, so it is not kept in your terminal history.
import bcrypt from 'bcryptjs';
import { checkConnection, db } from '../src/db.js';
import { addUser, loginTaken } from '../src/services/users.js';
import { check, optionalEmail, password, phone, text, z } from '../src/validate.js';

const [name, mobile, email] = process.argv.slice(2);
try {
  const b = check(z.object({ name: text('name', 80), phone, email: optionalEmail }), { name, phone: mobile, email });
  const hash = b.email ? await bcrypt.hash(check(password, process.env.SUPER_PASSWORD ?? ''), 10) : null;
  await checkConnection();
  await db.runTransaction(async (t) => {
    if ((await loginTaken('phone', b.phone, t)) || (await loginTaken('email', b.email, t))) throw new Error('This mobile number or email already has a login.');
    addUser(t, { role: 'super', ...b, password_hash: hash });
  });
  console.log(`${b.name} can now sign in as super admin.`);
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally { await db.terminate(); }
