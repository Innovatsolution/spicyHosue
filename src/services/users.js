// People and their accounts. One mobile number or email can have many accounts, for example the admin
// of a PG and of a hotel, or two people in one family. A logins document lists the accounts of each number and email.
import { arrayRemove, arrayUnion, db, loginRef, newId, rows, users } from '../db.js';
import { today } from '../dates.js';

export async function findUsers(kind, value, t) {
  if (!value) return [];
  const login = await (t ? t.get(loginRef(kind, value)) : loginRef(kind, value).get());
  const { user_id: first, user_ids: more = [] } = login.data() ?? {};
  const ids = [...new Set([...(first ? [first] : []), ...more])];
  if (!ids.length) return [];
  const refs = ids.map((id) => users.doc(String(id)));
  return rows({ docs: await (t ? t.getAll(...refs) : db.getAll(...refs)) }).filter((u) => u?.[kind] === value).sort((a, b) => a.id - b.id);
}

export const newUser = (data) => ({ email: null, password_hash: null, active: true, token_version: 0, property_id: null, open_stays: [], created_on: today(), ...data });
export const addLogin = (t, kind, value, id) => value && t.set(loginRef(kind, value), { user_ids: arrayUnion(id) }, { merge: true });
export const removeLogin = (t, kind, value, id) => value && t.set(loginRef(kind, value), { user_ids: arrayRemove(id) }, { merge: true });

export function addUser(t, data) {
  const id = newId();
  t.create(users.doc(String(id)), newUser(data));
  addLogin(t, 'phone', data.phone, id);
  addLogin(t, 'email', data.email, id);
  return id;
}
