// Rent and hotel bills: what each person was charged, what they paid and what is left.
import { appMonths, db, inside, row, rows } from '../db.js';
import { addDays, addMonths, monthOf, monthsBetween, nights, thisMonth, today } from '../dates.js';
import { APP_FEE_DUE_DAY } from '../catalog.js';

const later = (a, b) => (a > b ? a : b);
const total = (list) => list.reduce((n, x) => n + x.amount, 0);
export const dueDate = (month, dueDay, fromDate) => later(`${month}-${String(dueDay).padStart(2, '0')}`, fromDate);

// This month's rent and any missed months. A hotel has one bill for the whole stay.
export function missingCharges(property, stay) {
  if (property.type === 'hotel') return stay.charges.length ? [] : [{ period: 'stay', amount: stay.price * nights(stay.from_date, stay.checkout_date), due_date: stay.checkout_date }];
  if (stay.ended_on) return [];
  const has = new Set(stay.charges.map((c) => c.period));
  return monthsBetween(monthOf(stay.from_date), thisMonth()).filter((m) => !has.has(m)).map((m) => ({ period: m, amount: stay.price, due_date: dueDate(m, property.settings.due_day, stay.from_date) }));
}

// Saves the missing rent. Each stay is read again inside the transaction, so this is safe to run at any time.
export async function addMissingCharges(property, stays) {
  const behind = stays.filter((s) => missingCharges(property, s).length).map((s) => s.id);
  const fixed = new Map();
  for (let i = 0; i < behind.length; i += 50) {
    const refs = behind.slice(i, i + 50).map((id) => inside(property, 'stays').doc(String(id)));
    const done = await db.runTransaction(async (t) => (await t.getAll(...refs)).map(row).filter(Boolean).map((s) => {
      const charges = [...s.charges, ...missingCharges(property, s)];
      if (charges.length > s.charges.length) t.update(inside(property, 'stays').doc(String(s.id)), { charges });
      return { ...s, charges };
    }));
    done.forEach((s) => fixed.set(s.id, s));
  }
  return stays.map((s) => fixed.get(s.id) ?? s);
}

// Everyone staying now, and people who left without clearing their bill.
export async function openStays(property) {
  const stays = rows(await inside(property, 'stays').where('listed', '==', true).get());
  return (await addMissingCharges(property, stays)).sort((a, b) => a.unit_id - b.unit_id || a.id - b.id);
}

// Payments clear the oldest charge first.
export function settle(charges, paid, on = today()) {
  let rest = paid;
  const unpaid = [];
  for (const c of [...charges].sort((a, b) => (a.due_date < b.due_date ? -1 : 1))) {
    const used = Math.min(rest, c.amount);
    rest -= used;
    if (used < c.amount) unpaid.push({ dueDate: c.due_date, period: c.period, left: c.amount - used, started: used > 0 });
  }
  const charged = total(charges);
  const oldest = unpaid[0];
  const status = !oldest ? 'Paid' : oldest.dueDate < on ? 'Overdue' : oldest.started ? 'Part paid' : 'Due';
  const last = charges.reduce((a, c) => (!a || c.due_date > a.due_date ? c : a), null);
  return { charged, paid, balance: Math.max(0, charged - paid), status, dueDate: oldest?.dueDate ?? last?.due_date ?? null, unpaid };
}
export const moneyOf = (stay) => settle(stay.charges, stay.paid);
export const nextMonthDue = (dueDay) => dueDate(addMonths(thisMonth(), 1), dueDay, '');

// The app fee an admin pays each month.
export const appMonthRef = (propertyId, month) => appMonths.doc(`${propertyId}_${month}`);
export async function feeBook(fromMonth) {
  const found = await appMonths.where('month', '>=', fromMonth).get();
  return new Map(found.docs.map((d) => [d.id, d.data()]));
}
export function feeFor(property, month, payments = []) {
  const paused = property.pauses.some((p) => month >= p.from_month && (!p.to_month || month < p.to_month));
  const started = month >= monthOf(property.joined_on);
  const fees = [...property.fees].sort((a, b) => (a.from_month < b.from_month ? 1 : -1));
  const fee = started && !paused ? fees.find((f) => f.from_month <= month)?.amount ?? 0 : 0;
  const paid = total(payments);
  const balance = Math.max(0, fee - paid);
  // A new account gets a week for its first payment.
  const due = monthOf(property.joined_on) === month ? addDays(property.joined_on, 7) : `${month}-${String(APP_FEE_DUE_DAY).padStart(2, '0')}`;
  const status = !fee && !paid ? 'No fee' : !balance ? 'Paid' : due < today() ? 'Overdue' : paid ? 'Part paid' : 'Due';
  return { month, fee, paid, balance, dueDate: due, status, payments };
}
