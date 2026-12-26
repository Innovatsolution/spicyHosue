// The connection to Firestore, where everything is kept, and the list of collections.
//
// users          one per person
// logins         "phone:98..." or "email:a@b.com" -> the accounts of that number or email
// properties     name, fees, floors, room types, staff and reminder settings
//   layout/rooms   every room and who is in it, in one document
//   stays          one per booking, with its bills and the total paid (files/proof holds the ID photo)
//   payments, expenses, complaints, reminders
//   months         totals per month, so the dashboard does not read every payment
// app_months     app fee payments, one document per property and month
// app_reminders  app fee reminders sent to admins
// food_days      meal choices, one document per PG and day; only today and tomorrow are kept
// public_links   public link -> property
// settings       choices of the super admin
// codes          OTP and password reset codes
//
// Days are text like 2026-01-31 and months like 2026-01. Money is whole rupees.
import crypto from 'node:crypto';
import { cert, initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { config } from './config.js';

async function connect() {
  if (config.memory) {
    const { FirestoreMock } = await import('@firebase-bridge/firestore-admin');
    const memory = new FirestoreMock();
    // It finds conflicts by the time in milliseconds, so no two moments may be the same.
    let now = 0;
    memory.systemTime.custom(() => { now = Math.max(now + 1, Date.now()); return new Date(now); });
    return memory.createDatabase().firestore();
  }
  const { projectId, clientEmail, privateKey } = config.firebase;
  // Google's emulator needs no key.
  const app = initializeApp(process.env.FIRESTORE_EMULATOR_HOST ? { projectId: projectId || 'spicyspace-local' } : { projectId, credential: cert({ projectId, clientEmail, privateKey }) });
  return getFirestore(app);
}
export const db = await connect();
export const { increment, arrayUnion, arrayRemove } = FieldValue;

export const users = db.collection('users');
export const properties = db.collection('properties');
export const appMonths = db.collection('app_months');
export const appReminders = db.collection('app_reminders');
export const codes = db.collection('codes');
export const foodDays = db.collection('food_days');
export const appSettings = db.collection('settings').doc('app');
export const publicLinkRef = (token) => db.collection('public_links').doc(token);
export const loginRef = (kind, value) => db.collection('logins').doc(`${kind}:${encodeURIComponent(value)}`);
export const propertyRef = (p) => properties.doc(String(p.id));
export const inside = (p, name) => propertyRef(p).collection(name);
export const layoutRef = (p) => inside(p, 'layout').doc('rooms');
export const monthRef = (p, month) => inside(p, 'months').doc(month);

// Ids are numbers that grow with time, so sorting by id is sorting by age.
let last = 0;
export function newId() {
  last = Math.max(last + 1, Date.now() * 1024 + crypto.randomInt(1024));
  return last;
}
export const row = (snap) => (snap.exists ? { ...snap.data(), id: Number(snap.id) } : null);
export const rows = (result) => result.docs.map(row);
export const get = async (ref, t) => row(await (t ? t.get(ref) : ref.get()));

// Fails early with a clear reason when the Firebase settings are wrong.
export async function checkConnection() {
  let timer;
  const slow = new Promise((_, no) => { timer = setTimeout(() => no(new Error('Firestore did not answer in 20 seconds. Check the internet connection.')), 20e3); });
  try { await Promise.race([properties.limit(1).get(), slow]); } catch (e) {
    const reason = {
      5: 'This Firebase project has no Firestore database yet. Create it in the Firebase console under Firestore Database.',
      7: 'This key may not use Firestore. Check that Firestore is turned on and the key belongs to this project.',
      16: 'Firebase refused the key. Check FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY.',
    }[e.code];
    throw new Error(reason ? `${reason}\n(${e.message})` : e.message);
  } finally { clearTimeout(timer); }
}
