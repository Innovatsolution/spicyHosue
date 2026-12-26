// People and their logins. Each mobile number and email has its own document, so none is used twice.
import { get, loginRef, newId, users } from '../db.js';
import { today } from '../dates.js';

export const loginTaken = async (kind, value, t) => (value ? (await t.get(loginRef(kind, value))).data()?.user_id ?? null : null);

export async function findUser(kind, value, t) {
  const login = await (t ? t.get(loginRef(kind, value)) : loginRef(kind, value).get());
  return login.exists ? get(users.doc(String(login.data().user_id)), t) : null;
}

export const newUser = (data) => ({ email: null, password_hash: null, active: true, token_version: 0, property_id: null, property_ids: [], open_stays: [], created_on: today(), ...data });

// Check loginTaken first: Firestore wants every read in a transaction before the first write.
export function addUser(t, data) {
  const id = newId();
  t.create(users.doc(String(id)), newUser(data));
  if (data.phone) t.create(loginRef('phone', data.phone), { user_id: id });
  if (data.email) t.create(loginRef('email', data.email), { user_id: id });
  return id;
}
