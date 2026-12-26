import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { appReminders, db, get, layoutRef, newId, properties, propertyRef, rows } from '../db.js';
import { APP_FEE, CATALOG, rupees } from '../catalog.js';
import { lastMonths, monthOf, shortDay, thisMonth, today } from '../dates.js';
import { ApiError, bad, clash, missing } from '../errors.js';
import { check, day, id, idFrom, mode, month, monthFrom, optionalEmail, password, phone, rupee, text, z } from '../validate.js';
import { appMonthRef, feeBook, feeFor } from '../services/money.js';
import { propertyData } from '../services/properties.js';
import { sendMessage } from '../services/messaging.js';
import { autoBlockOn, blockChange, paymentsOf, releaseChange, setAutoBlock, unpaidEarlier } from '../services/blocking.js';
import { addUser, findUsers } from '../services/users.js';

export const superAdmin = Router();
const sum = (list, f) => list.reduce((n, x) => n + f(x), 0);
const allProperties = async () => rows(await properties.get()).sort((a, b) => a.id - b.id);
const oneProperty = async (propertyId, t) => (await get(properties.doc(String(propertyId)), t)) ?? (() => { throw missing('Property not found.'); })();
// Loads the fees of every property from a month onwards. Then ask it for any property and month.
async function loadFees(fromMonth) {
  const [list, book] = await Promise.all([allProperties(), feeBook(fromMonth)]);
  return { list, fee: (p, m) => feeFor(p, m, book.get(`${p.id}_${m}`)?.payments) };
}
const earliest = (...months) => months.sort()[0];

superAdmin.get('/dashboard', async (req, res) => {
  const selected = monthFrom(req);
  const { list, fee } = await loadFees(earliest(selected, lastMonths(24)[0]));
  const months = lastMonths(6);
  const at = (m) => list.map((p) => ({ p, f: fee(p, m) }));
  const totals = (m) => { const l = at(m); return { month: m, collected: sum(l, (x) => x.f.paid), pending: sum(l, (x) => x.f.balance) }; };
  const owed = list.map((p) => sum(lastMonths(24), (m) => fee(p, m).balance));
  const now = at(selected);
  res.json({
    month: selected,
    totals: totals(selected),
    now: { unpaidAll: sum(owed, (x) => x), adminsOwing: owed.filter(Boolean).length, active: list.filter((p) => p.active).length, blocked: list.filter((p) => !p.active).length },
    months: months.map(totals),
    byType: Object.keys(CATALOG).map((type) => ({ type, amount: sum(now.filter((x) => x.p.type === type), (x) => x.f.paid) })),
    byProperty: list.map((p) => ({ id: p.id, name: p.name, amount: sum(months, (m) => fee(p, m).paid) })).sort((a, b) => b.amount - a.amount),
    unpaid: now.filter((x) => x.f.balance > 0).map(({ p, f }) => ({ id: p.id, name: p.name, admin: p.admin, phone: p.phone, balance: f.balance, status: f.status })),
  });
});

superAdmin.get('/properties', async (_req, res) => {
  const list = await allProperties();
  const layouts = list.length ? await db.getAll(...list.map(layoutRef)) : [];
  res.json(list.map((p, i) => {
    const units = (layouts[i].data()?.rooms ?? []).flatMap((r) => r.units);
    const { amount } = [...p.fees].sort((a, b) => (a.from_month < b.from_month ? 1 : -1))[0];
    return { id: p.id, type: p.type, name: p.name, city: p.city, active: p.active, blockedFor: p.active ? null : p.blocked_for ?? 'manual', admin: p.admin, phone: p.phone, email: p.email, places: units.length, vacant: units.filter((u) => !u.stay_id).length, fee: amount };
  }));
});

const newProperty = z.object({ type: z.enum(['pg', 'hotel', 'apt'], 'Choose the property type.'), name: text('property name', 80), city: z.string().trim().max(60).optional().default(''), admin: text('admin name', 80), phone, email: optionalEmail, password: z.string().optional().default(''), fee: rupee('monthly fee').optional() });

superAdmin.post('/properties', async (req, res) => {
  const b = check(newProperty, req.body);
  if (b.password) check(password, b.password);
  const typedHash = b.password ? await bcrypt.hash(b.password, 10) : null;
  const propertyId = await db.runTransaction(async (t) => {
    // The same person may run many properties. Only the very same property is stopped, for example after a double tap.
    const others = (await findUsers('phone', b.phone, t)).filter((u) => u.role === 'admin');
    const theirs = others.length ? rows({ docs: await t.getAll(...others.map((u) => properties.doc(String(u.property_id)))) }) : [];
    if (theirs.some((p) => p.type === b.type && p.name.toLowerCase() === b.name.toLowerCase())) throw clash(`${b.name} is already added for this mobile number.`);
    // With no password typed, the owner keeps using the password of their other property.
    const same = others.find((u) => u.password_hash && (!b.email || u.email === b.email));
    const hash = typedHash ?? same?.password_hash ?? null;
    if (b.email && !hash) check(password, b.password);
    const newPropertyId = newId();
    const adminId = addUser(t, { role: 'admin', name: b.admin, phone: b.phone, email: b.email, password_hash: hash, property_id: newPropertyId });
    t.create(properties.doc(String(newPropertyId)), propertyData({ ...b, adminId, fee: b.fee ?? APP_FEE[b.type] }));
    return newPropertyId;
  });
  res.status(201).json({ id: propertyId });
});

superAdmin.patch('/properties/:id', async (req, res) => {
  const propertyId = idFrom(req);
  const b = check(z.object({ active: z.boolean().optional(), fee: rupee('new fee').optional(), fromMonth: month.optional() }), req.body);
  await db.runTransaction(async (t) => {
    const p = await oneProperty(propertyId, t);
    const change = {};
    if (b.active !== undefined && b.active !== p.active) {
      Object.assign(change, b.active ? releaseChange(p) : blockChange(p, 'manual'));
    }
    if (b.fee) {
      const from = b.fromMonth ?? thisMonth();
      change.fees = [...p.fees.filter((f) => f.from_month < from), { from_month: from, amount: b.fee }];
    }
    if (Object.keys(change).length) t.update(propertyRef(p), change);
  });
  res.json({ ok: true });
});

superAdmin.get('/settings', async (_req, res) => res.json({ autoBlock: await autoBlockOn() }));
superAdmin.put('/settings', async (req, res) => {
  const { autoBlock } = check(z.object({ autoBlock: z.boolean() }), req.body);
  await setAutoBlock(autoBlock);
  res.json({ ok: true });
});

superAdmin.get('/payments', async (req, res) => {
  const selected = monthFrom(req);
  const months = lastMonths(6);
  const [{ list, fee }, sent] = await Promise.all([loadFees(earliest(selected, months[0])), appReminders.where('month', '==', selected).get()]);
  const notes = rows(sent).sort((a, b) => b.id - a.id);
  res.json({
    month: selected,
    months,
    rows: list.map((p) => {
      const f = fee(p, selected);
      const last = f.payments.at(-1);
      return {
        id: p.id, type: p.type, name: p.name, admin: p.admin, phone: p.phone, since: monthOf(p.joined_on), ...f, paidOn: last?.paid_on ?? null, mode: last?.mode ?? null,
        reminders: notes.filter((r) => r.property_id === p.id).map((r) => ({ id: r.id, at: r.created_at, status: r.status })),
        grid: months.map((m) => { const g = fee(p, m); return { month: m, paid: g.paid, status: g.status }; }),
      };
    }),
  });
});

superAdmin.post('/payments', async (req, res) => {
  const b = check(z.object({ propertyId: id, month, amount: rupee('amount'), mode, paidOn: day('payment date') }), req.body);
  if (b.paidOn > today()) throw bad('The payment date cannot be in the future.');
  const released = await db.runTransaction(async (t) => {
    const p = await oneProperty(b.propertyId, t);
    const ref = appMonthRef(p.id, b.month);
    const saved = await paymentsOf(t, p.id);
    const payments = saved(b.month) ?? [];
    const { balance } = feeFor(p, b.month, payments);
    if (!balance) throw bad('Nothing is due for this month.');
    if (b.amount > balance) throw bad(`Only ${rupees(balance)} is due for this month.`);
    const all = [...payments, { amount: b.amount, mode: b.mode, paid_on: b.paidOn }];
    t.set(ref, { property_id: p.id, month: b.month, payments: all });
    // An account that was blocked automatically opens again once the earlier months are paid.
    const release = !p.active && p.blocked_for === 'unpaid' && !unpaidEarlier(p, (m) => (m === b.month ? all : saved(m)));
    if (release) t.update(propertyRef(p), releaseChange(p));
    return release;
  });
  res.status(201).json({ ok: true, released });
});

superAdmin.post('/properties/:id/remind', async (req, res) => {
  const p = await oneProperty(idFrom(req));
  const { month: m } = check(z.object({ month }), req.body);
  const f = feeFor(p, m, (await appMonthRef(p.id, m).get()).data()?.payments);
  if (!f.balance) throw bad('Nothing is due for this month.');
  const message = `Hello ${p.admin}, ${rupees(f.balance)} for ${p.name} on SpicySpace is due on ${shortDay(f.dueDate)}. Please pay to keep your account active.`;
  try { await sendMessage({ channel: 'WhatsApp', phone: p.phone, message, kind: 'app-fee-reminder' }); } catch { throw new ApiError(502, 'The message could not be sent. Try again later.'); }
  await appReminders.doc(String(newId())).create({ property_id: p.id, month: m, channel: 'WhatsApp', message, status: 'sent', created_at: new Date().toISOString() });
  res.json({ ok: true });
});
