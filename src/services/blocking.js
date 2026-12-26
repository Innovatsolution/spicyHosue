// Blocking an account stops its admin and residents from signing in. Nothing is deleted.
// The super admin can block and release any account. Accounts with an unpaid app fee
// from an earlier month are also blocked automatically, once a day, unless that is turned off.
import { appMonths, appSettings, db, get, properties, propertyRef, rows } from '../db.js';
import { addMonths, lastMonths, thisMonth, today } from '../dates.js';
import { feeBook, feeFor } from './money.js';
import { remindAt } from './reminders.js';

// The fee for the current month still counts. New fees stop from the next month until the account is released.
export const blockChange = (p, reason) => ({ active: false, blocked_for: reason, remind_at: null, pauses: [...p.pauses, { from_month: addMonths(thisMonth(), 1), to_month: null }] });
// After a release, automatic blocking leaves the account alone until the next month.
export const releaseChange = (p) => ({ active: true, blocked_for: null, released_month: thisMonth(), remind_at: remindAt(p.settings, true), pauses: p.pauses.map((x) => (x.to_month ? x : { ...x, to_month: thisMonth() })) });

const EARLIER = () => lastMonths(24).slice(0, -1);
// payments(month) gives the list of payments for that month.
export const unpaidEarlier = (p, payments) => EARLIER().reduce((n, m) => n + feeFor(p, m, payments(m)).balance, 0);
export async function paymentsOf(t, propertyId) {
  const months = new Map((await t.get(appMonths.where('property_id', '==', propertyId))).docs.map((d) => [d.data().month, d.data().payments]));
  return (m) => months.get(m);
}

export const autoBlockOn = async () => (await appSettings.get()).data()?.auto_block ?? true;
export const setAutoBlock = (on) => appSettings.set({ auto_block: on, checked_on: today() }, { merge: true }); // starts with tomorrow's check

export async function blockUnpaid(day = today()) {
  const mine = await db.runTransaction(async (t) => {
    const saved = (await t.get(appSettings)).data() ?? {};
    if (saved.auto_block === false || saved.checked_on === day) return false;
    t.set(appSettings, { checked_on: day }, { merge: true });
    return true;
  });
  if (!mine) return [];
  const [found, book] = await Promise.all([properties.where('active', '==', true).get(), feeBook(EARLIER()[0])]);
  const late = rows(found).filter((p) => p.released_month !== thisMonth() && unpaidEarlier(p, (m) => book.get(`${p.id}_${m}`)?.payments) > 0);
  const blocked = [];
  for (const { id } of late) {
    // Look again inside the transaction, in case a payment was just recorded.
    const name = await db.runTransaction(async (t) => {
      const p = await get(properties.doc(String(id)), t);
      if (!p.active || !unpaidEarlier(p, await paymentsOf(t, id))) return null;
      t.update(propertyRef(p), blockChange(p, 'unpaid'));
      return p.name;
    });
    if (name) blocked.push(name);
  }
  return blocked;
}
