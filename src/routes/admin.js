import crypto from 'node:crypto';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { db, get, increment, inside, layoutRef, monthRef, newId, propertyRef, publicLinkRef, rows, users } from '../db.js';
import { CATALOG, PAYMENT_MODES, placeName, rupees } from '../catalog.js';
import { addDays, lastMonths, monthOf, thisMonth, today } from '../dates.js';
import { ApiError, bad, clash, missing } from '../errors.js';
import { check, day, id, idFrom, mode, monthFrom, optionalEmail, password, phone, rupee, rupeeOrZero, text, z } from '../validate.js';
import { addMissingCharges, missingCharges, moneyOf, openStays, settle } from '../services/money.js';
import { foodBoard, setUpFood, setupRule } from '../services/food.js';
import { nextReminder, remindAt, remindStay } from '../services/reminders.js';
import { daysRule, leaveRule, noticeDays, setLeaving } from '../services/notice.js';
import { readProof, removeProof, saveProof } from '../services/proof.js';
import { addLogin, addUser, findUsers, removeLogin } from '../services/users.js';
import { onePhoto, photoOptions } from '../uploads.js';

export const admin = Router();
const sum = (list, f) => list.reduce((n, x) => n + Number(f(x)), 0);
const byAge = (a, b) => a.id - b.id;
const MAX_ROOMS = 1000; // every room of a property is in one document, which has a size limit
const roomsOf = async (p, t) => (t ? await t.get(layoutRef(p)) : await layoutRef(p).get()).data()?.rooms ?? [];
const free = (units) => units.filter((u) => !u.stay_id).length;
const unitsOf = (rooms) => rooms.flatMap((r) => r.units);
// Changes the property document itself: floors, room types, staff and settings.
const changeProperty = (p, change) => db.runTransaction(async (t) => { t.update(propertyRef(p), await change(await get(propertyRef(p), t), t)); });

admin.get('/property', async (req, res) => {
  const p = req.property;
  const { complaintCategories, sharedPlaces, expenseCategories } = CATALOG[p.type];
  res.json({ id: p.id, type: p.type, name: p.name, city: p.city, complaintCategories, sharedPlaces, expenseCategories, paymentModes: PAYMENT_MODES, openComplaints: p.open_complaints, noticeDays: noticeDays(p) });
});

/* Dashboard */
async function monthTotals(p, months) {
  const found = new Map((await db.getAll(...months.map((m) => monthRef(p, m)))).map((d) => [d.id, d.data()]));
  return (m) => ({ received: 0, expenses: 0, categories: {}, ...found.get(m) });
}
const byCategory = (totals) => Object.entries(totals.categories).filter(([, n]) => n > 0).map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount);
const addReceived = (t, p, paidOn, amount) => t.set(monthRef(p, monthOf(paidOn)), { received: increment(amount) }, { merge: true });
const addExpense = (t, p, spentOn, category, amount) => t.set(monthRef(p, monthOf(spentOn)), { expenses: increment(amount), categories: { [category]: increment(amount) } }, { merge: true });

admin.get('/dashboard', async (req, res) => {
  const p = req.property;
  const selected = monthFrom(req);
  const months = lastMonths(6);
  const [totals, rooms, stays] = await Promise.all([monthTotals(p, [...new Set([...months, selected])]), roomsOf(p), openStays(p)]);
  const units = unitsOf(rooms);
  const line = (m) => ({ month: m, received: totals(m).received, expenses: totals(m).expenses });
  res.json({
    month: selected, totals: line(selected), months: months.map(line), categories: byCategory(totals(selected)),
    now: { toCollect: sum(stays, (s) => moneyOf(s).balance), places: units.length, vacant: free(units), openComplaints: p.open_complaints },
    occupancy: typesOf(p).map((type) => { const l = unitsOf(rooms.filter((r) => r.room_type_id === type.id)); return { name: type.name, places: l.length, full: l.length - free(l) }; }).filter((x) => x.places),
  });
});

/* Floors and room types */
const typesOf = (p) => [...p.room_types].sort((a, b) => a.capacity - b.capacity || byAge(a, b));
const usage = (rooms) => ({ rooms: rooms.length, vacant: free(unitsOf(rooms)) });

admin.get('/floors', async (req, res) => {
  const rooms = await roomsOf(req.property);
  const floors = [...req.property.floors].sort((a, b) => a.sort - b.sort || byAge(a, b));
  res.json(floors.map((f) => ({ id: f.id, name: f.name, ...usage(rooms.filter((r) => r.floor_id === f.id)) })));
});
const NAMED = ['ground floor', 'first floor', 'second floor', 'third floor', 'fourth floor', 'fifth floor', 'sixth floor', 'seventh floor', 'eighth floor', 'ninth floor', 'tenth floor'];
admin.post('/floors', async (req, res) => {
  const { name } = check(z.object({ name: text('floor name', 40) }), req.body);
  const floorId = newId();
  await changeProperty(req.property, ({ floors }) => {
    if (floors.some((f) => f.name.toLowerCase() === name.toLowerCase())) throw clash(`${name} already exists.`);
    const known = NAMED.indexOf(name.toLowerCase());
    return { floors: [...floors, { id: floorId, name, sort: known >= 0 ? known : Math.max(100, ...floors.map((f) => f.sort)) + 1 }] };
  });
  res.status(201).json({ id: floorId });
});
admin.delete('/floors/:id', async (req, res) => {
  const floorId = idFrom(req);
  await changeProperty(req.property, async (p, t) => {
    if (!p.floors.some((f) => f.id === floorId)) throw missing('Floor not found.');
    if ((await roomsOf(p, t)).some((r) => r.floor_id === floorId)) throw clash('Remove the rooms on this floor first.');
    return { floors: p.floors.filter((f) => f.id !== floorId) };
  });
  res.json({ ok: true });
});

admin.get('/room-types', async (req, res) => {
  const rooms = await roomsOf(req.property);
  res.json(typesOf(req.property).map((type) => ({ ...type, ...usage(rooms.filter((r) => r.room_type_id === type.id)) })));
});
admin.post('/room-types', async (req, res) => {
  const b = check(z.object({ name: text('name', 40), capacity: z.coerce.number().int().min(1, 'Choose the number of beds.').max(10, 'Up to 10 beds are allowed.'), price: rupee('price') }), req.body);
  const typeId = newId();
  await changeProperty(req.property, (p) => {
    if (p.room_types.some((x) => x.name.toLowerCase() === b.name.toLowerCase())) throw clash(`${b.name} already exists.`);
    return { room_types: [...p.room_types, { id: typeId, ...b }] };
  });
  res.status(201).json({ id: typeId });
});
admin.delete('/room-types/:id', async (req, res) => {
  const typeId = idFrom(req);
  await changeProperty(req.property, async (p, t) => {
    if (!p.room_types.some((x) => x.id === typeId)) throw missing('Type not found.');
    if ((await roomsOf(p, t)).some((r) => r.room_type_id === typeId)) throw clash('Remove the rooms of this type first.');
    return { room_types: p.room_types.filter((x) => x.id !== typeId) };
  });
  res.json({ ok: true });
});

/* Rooms and who is in them */
const stayView = (p, s, money = moneyOf(s)) => ({
  id: s.id, name: s.name, phone: s.phone, email: s.email, place: placeName(p.type, s.number, s.label), price: s.price, deposit: s.deposit, fromDate: s.from_date, checkoutDate: s.checkout_date, endedOn: s.ended_on, remind: s.remind, leaveOn: s.leave_on ?? null, noticeOn: s.notice_on ?? null, hasProof: !!s.has_proof,
  charged: money.charged, paid: money.paid, balance: money.balance, status: money.status, dueDate: money.dueDate, nextReminder: s.ended_on ? 'Left' : nextReminder(p.settings, p.type, s, money),
});

admin.get('/rooms', async (req, res) => {
  const p = req.property;
  const [rooms, stays] = await Promise.all([roomsOf(p), openStays(p)]);
  const owes = new Set(stays.filter((s) => moneyOf(s).balance > 0).map((s) => s.id));
  // Who gave a leaving date, to show it on their bed or flat.
  const leaving = new Map(stays.filter((s) => s.leave_on && !s.ended_on).map((s) => [s.id, { on: s.leave_on, givenOn: s.notice_on, name: s.name }]));
  const types = new Map(p.room_types.map((x) => [x.id, x]));
  res.json(rooms.sort((a, b) => a.number.localeCompare(b.number, 'en', { numeric: true })).map((r) => ({
    id: r.id, number: r.number, price: r.price, floorId: r.floor_id, typeId: r.room_type_id, type: types.get(r.room_type_id).name, capacity: types.get(r.room_type_id).capacity,
    units: r.units.map((u) => ({ id: u.id, label: u.label, stayId: u.stay_id, owes: owes.has(u.stay_id), leaving: leaving.get(u.stay_id) ?? null })),
  })));
});

admin.post('/rooms', async (req, res) => {
  const b = check(z.object({ number: text(req.property.type === 'apt' ? 'flat number' : 'room number', 20), floorId: id, typeId: id, price: rupee('price') }), req.body);
  const roomId = newId();
  await db.runTransaction(async (t) => {
    const p = await get(propertyRef(req.property), t);
    const rooms = await roomsOf(p, t);
    const type = p.room_types.find((x) => x.id === b.typeId);
    if (!p.floors.some((f) => f.id === b.floorId)) throw bad('Choose a floor.');
    if (!type) throw bad('Choose the type.');
    if (rooms.some((r) => r.number.toLowerCase() === b.number.toLowerCase())) throw clash(`${b.number} already exists.`);
    if (rooms.length >= MAX_ROOMS) throw bad(`A property can have up to ${MAX_ROOMS} rooms.`);
    const labels = p.type === 'pg' ? [...'ABCDEFGHIJ'].slice(0, type.capacity) : [''];
    t.set(layoutRef(p), { rooms: [...rooms, { id: roomId, number: b.number, price: b.price, floor_id: b.floorId, room_type_id: type.id, units: labels.map((label) => ({ id: newId(), label, stay_id: null })) }] });
  });
  res.status(201).json({ id: roomId });
});
// Past stays keep the room number themselves, so an empty room can simply go.
admin.delete('/rooms/:id', async (req, res) => {
  const roomId = idFrom(req);
  await db.runTransaction(async (t) => {
    const rooms = await roomsOf(req.property, t);
    const room = rooms.find((r) => r.id === roomId);
    if (!room) throw missing('Room not found.');
    if (free(room.units) < room.units.length) throw clash('Someone is staying here. Mark it vacant first.');
    t.set(layoutRef(req.property), { rooms: rooms.filter((r) => r.id !== roomId) });
  });
  res.json({ ok: true });
});

const booking = z.object({ unitIds: z.array(id).min(1, 'Choose at least one place.').max(30), name: text('name', 80), phone, email: optionalEmail, password: z.string().optional().default(''), fromDate: day('start date'), checkoutDate: z.string().optional(), deposit: rupeeOrZero('deposit'), paid: rupeeOrZero('amount paid'), mode });

admin.post('/stays', async (req, res) => {
  const p = req.property;
  const b = check(booking, req.body);
  const hotel = p.type === 'hotel';
  if (b.fromDate > today()) throw bad('The start date cannot be in the future.');
  if (b.fromDate < addDays(today(), -366)) throw bad('The start date is more than a year ago.');
  if (hotel) { check(day('check-out date'), b.checkoutDate); if (b.checkoutDate <= b.fromDate) throw bad('The check-out date must be after the check-in date.'); if (b.checkoutDate < today()) throw bad('The check-out date has passed.'); }
  const unitIds = [...new Set(b.unitIds)];
  const hash = b.password ? await bcrypt.hash(check(password, b.password), 10) : null;

  const stayIds = await db.runTransaction(async (t) => {
    // Firestore wants every read first, then the writes.
    const rooms = await roomsOf(p, t);
    const saveResident = await findOrAddResident(t, p, b, hash);
    const places = unitIds.map((unitId) => { const room = rooms.find((r) => r.units.some((u) => u.id === unitId)); return { room, unit: room?.units.find((u) => u.id === unitId) }; });
    if (places.some((x) => !x.room)) throw bad('One of these places no longer exists. Refresh and try again.');
    if (places.some((x) => x.unit.stay_id)) throw clash('This place was just taken. Refresh and try again.');

    const stays = places.map(({ room, unit }, i) => {
      const stay = {
        id: newId(), unit_id: unit.id, room_id: room.id, number: room.number, label: unit.label, name: b.name, phone: b.phone, email: b.email,
        from_date: b.fromDate, checkout_date: hotel ? b.checkoutDate : null, ended_on: null, price: room.price, deposit: i ? 0 : b.deposit, remind: true, listed: true, charges: [], paid: 0,
      };
      stay.charges = missingCharges(p, stay);
      unit.stay_id = stay.id;
      return stay;
    });
    const due = sum(stays, (s) => moneyOf(s).balance);
    if (b.paid > due) throw bad(`Only ${rupees(due)} is due now.`);

    const userId = saveResident(stays.map((s) => s.id));
    let rest = b.paid;
    for (const { id: stayId, ...stay } of stays) {
      const amount = Math.min(rest, settle(stay.charges, 0).balance);
      rest -= amount;
      t.create(inside(p, 'stays').doc(String(stayId)), { ...stay, user_id: userId, paid: amount });
      if (amount) t.create(inside(p, 'payments').doc(String(newId())), { stay_id: stayId, amount, mode: b.mode, paid_on: today() });
    }
    if (b.paid) addReceived(t, p, today(), b.paid);
    t.set(layoutRef(p), { rooms });
    return stays.map((s) => s.id);
  });
  res.status(201).json({ stayIds });
});

// The same number may be used by anyone, anywhere: the owner, someone at another property, or a family member here.
// Only the same name and number at this property is the same person, who then keeps one login for all their places.
// Reads now and gives back a function that saves, because reads must come before writes.
async function findOrAddResident(t, p, b, hash) {
  const known = (await findUsers('phone', b.phone, t)).find((u) => u.role === 'user' && u.property_id === p.id && u.name.toLowerCase() === b.name.toLowerCase());
  if (b.email && !hash && !known?.password_hash) check(password, b.password);
  if (!known) return (stayIds) => addUser(t, { role: 'user', name: b.name, phone: b.phone, email: b.email, password_hash: hash, property_id: p.id, open_stays: stayIds });
  const newEmail = b.email && b.email !== known.email;
  return (stayIds) => {
    t.update(users.doc(String(known.id)), {
      active: true, open_stays: [...known.open_stays, ...stayIds],
      ...(newEmail && { email: b.email }), ...(hash && { password_hash: hash, token_version: known.token_version + 1 }),
    });
    if (newEmail) { removeLogin(t, 'email', known.email, known.id); addLogin(t, 'email', b.email, known.id); }
    return known.id;
  };
}

const stayRef = (p, stayId) => inside(p, 'stays').doc(String(stayId));
async function oneStay(req) {
  const s = await get(stayRef(req.property, idFrom(req)));
  if (!s) throw missing('This stay was not found.');
  return (await addMissingCharges(req.property, [s]))[0];
}

admin.get('/stays/:id', async (req, res) => {
  const p = req.property;
  const s = await oneStay(req);
  const of = (name) => inside(p, name).where('stay_id', '==', s.id).get();
  const [pays, notes] = await Promise.all([of('payments'), of('reminders')]);
  const newest = (key) => (a, b) => (a[key] < b[key] ? 1 : a[key] > b[key] ? -1 : b.id - a.id);
  res.json({
    ...stayView(p, s),
    unpaid: moneyOf(s).unpaid,
    charges: [...s.charges].sort(newest('due_date')).map((c) => ({ period: c.period, amount: c.amount, dueDate: c.due_date })),
    history: [
      ...rows(pays).sort(newest('paid_on')).map((x) => ({ kind: 'payment', amount: x.amount, mode: x.mode, at: x.paid_on })),
      ...rows(notes).sort(newest('created_at')).slice(0, 20).map((x) => ({ kind: 'reminder', channel: x.channel, status: x.status, at: x.created_at })),
    ].sort((a, b) => monthDay(b.at).localeCompare(monthDay(a.at))),
  });
});
const monthDay = (at) => at.slice(0, 10);

admin.post('/stays/:id/payments', async (req, res) => {
  const p = req.property;
  const b = check(z.object({ amount: rupee('amount'), mode, paidOn: day('payment date').optional() }), req.body);
  const paidOn = b.paidOn ?? today();
  if (paidOn > today()) throw bad('The payment date cannot be in the future.');
  const ref = stayRef(p, idFrom(req));
  await db.runTransaction(async (t) => {
    // Reading the stay here means a double tap cannot record the same payment twice.
    const s = await get(ref, t);
    if (!s) throw missing('This stay was not found.');
    const charges = [...s.charges, ...missingCharges(p, s)];
    const { balance } = settle(charges, s.paid);
    if (!balance) throw bad('Nothing is due.');
    if (b.amount > balance) throw bad(`Only ${rupees(balance)} is due.`);
    t.update(ref, { charges, paid: s.paid + b.amount, listed: !s.ended_on || b.amount < balance });
    t.create(inside(p, 'payments').doc(String(newId())), { stay_id: s.id, amount: b.amount, mode: b.mode, paid_on: paidOn });
    addReceived(t, p, paidOn, b.amount);
  });
  res.status(201).json({ ok: true });
});
admin.post('/stays/:id/end', async (req, res) => {
  const p = req.property;
  const { id: stayId } = await oneStay(req); // also adds this month's rent if it is missing
  await db.runTransaction(async (t) => {
    const s = await get(stayRef(p, stayId), t);
    if (s.ended_on) throw bad('This place is already vacant.');
    const rooms = await roomsOf(p, t);
    const resident = await get(users.doc(String(s.user_id)), t);
    const openStaysLeft = resident.open_stays.filter((x) => x !== stayId);
    t.update(stayRef(p, stayId), { ended_on: today(), listed: moneyOf(s).balance > 0 });
    t.update(users.doc(String(resident.id)), { open_stays: openStaysLeft, active: openStaysLeft.length > 0 });
    t.set(layoutRef(p), { rooms: rooms.map((r) => ({ ...r, units: r.units.map((u) => (u.stay_id === stayId ? { ...u, stay_id: null } : u)) })) });
  });
  res.json({ ok: true });
});
admin.patch('/stays/:id', async (req, res) => {
  const { remind } = check(z.object({ remind: z.boolean() }), req.body);
  const s = await oneStay(req);
  await stayRef(req.property, s.id).update({ remind });
  res.json({ ok: true });
});
// Government proof. Only this property's admin and the super admin can open it.
admin.get('/stays/:id/proof', async (req, res) => { res.set('cache-control', 'no-store'); res.json(await readProof(req.property, idFrom(req))); });
admin.put('/stays/:id/proof', onePhoto, async (req, res) => { await saveProof(req.property, idFrom(req), req.file); res.json({ ok: true }); });
admin.delete('/stays/:id/proof', async (req, res) => { await removeProof(req.property, idFrom(req)); res.json({ ok: true }); });
admin.put('/stays/:id/notice', async (req, res) => { await setLeaving(req.property, idFrom(req), check(leaveRule, req.body).leaveOn); res.json({ ok: true }); });
admin.put('/notice-days', async (req, res) => {
  const { days } = check(daysRule, req.body);
  await changeProperty(req.property, () => ({ notice_days: days }));
  res.json({ ok: true });
});
admin.post('/stays/:id/remind', async (req, res) => {
  const s = await oneStay(req);
  const money = moneyOf(s);
  if (!money.balance) throw bad('Nothing is due.');
  try { await remindStay(req.property, s, { amount: money.balance, dueDate: money.dueDate }); } catch { throw new ApiError(502, 'The message could not be sent. Try again later.'); }
  res.json({ ok: true });
});

/* Payment scheduler */
const OFFSETS = ['before', 'on', 'after'];
admin.get('/schedule', async (req, res) => {
  const p = req.property;
  const { settings } = p;
  const [stays, totals] = await Promise.all([openStays(p), monthTotals(p, [thisMonth()])]);
  const people = stays.map((s) => stayView(p, s));
  res.json({
    settings: { enabled: settings.enabled, dueDay: settings.due_day, offsets: settings.offsets.split(',').filter(Boolean), time: settings.time, channel: settings.channel, message: settings.message },
    received: totals(thisMonth()).received, toCollect: sum(people, (x) => x.balance), people,
  });
});
admin.put('/schedule', async (req, res) => {
  const b = check(z.object({ enabled: z.boolean(), dueDay: z.coerce.number().int().min(1, 'Choose the due day.').max(28, 'Choose a day from 1 to 28.'), offsets: z.array(z.enum(OFFSETS)), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Choose the time.'), channel: z.enum(['WhatsApp', 'SMS'], 'Choose WhatsApp or SMS.'), message: text('message', 400) }), req.body);
  await changeProperty(req.property, (p) => {
    const settings = { ...p.settings, enabled: b.enabled, due_day: b.dueDay, offsets: OFFSETS.filter((o) => b.offsets.includes(o)).join(','), time: b.time, channel: b.channel, message: b.message };
    return { settings, remind_at: remindAt(settings, p.active) };
  });
  res.json({ ok: true });
});

/* Expenses */
admin.get('/expenses', async (req, res) => {
  const p = req.property;
  const m = monthFrom(req);
  const before = lastMonths(2, m)[0];
  const [found, totals] = await Promise.all([inside(p, 'expenses').where('spent_on', '>=', `${m}-01`).where('spent_on', '<=', `${m}-31`).get(), monthTotals(p, [before, m])]);
  const list = rows(found).sort((a, b) => (a.spent_on < b.spent_on ? 1 : a.spent_on > b.spent_on ? -1 : b.id - a.id));
  res.json({ month: m, total: totals(m).expenses, previousMonth: before, previousTotal: totals(before).expenses, categories: byCategory(totals(m)), rows: list.map((r) => ({ id: r.id, spentOn: r.spent_on, category: r.category, amount: r.amount, note: r.note, mode: r.mode })) });
});
admin.post('/expenses', async (req, res) => {
  const b = check(z.object({ spentOn: day('date'), category: z.enum(CATALOG[req.property.type].expenseCategories, 'Choose what it was spent on.'), amount: rupee('amount'), note: z.string().trim().max(200, 'The note is too long.').optional().default(''), mode }), req.body);
  if (b.spentOn > today()) throw bad('The date cannot be in the future.');
  const expenseId = newId();
  await db.runTransaction(async (t) => {
    t.create(inside(req.property, 'expenses').doc(String(expenseId)), { spent_on: b.spentOn, category: b.category, amount: b.amount, note: b.note, mode: b.mode });
    addExpense(t, req.property, b.spentOn, b.category, b.amount);
  });
  res.status(201).json({ id: expenseId });
});
admin.delete('/expenses/:id', async (req, res) => {
  const ref = inside(req.property, 'expenses').doc(String(idFrom(req)));
  await db.runTransaction(async (t) => {
    const e = await get(ref, t);
    if (!e) throw missing('Expense not found.');
    t.delete(ref);
    addExpense(t, req.property, e.spent_on, e.category, -e.amount);
  });
  res.json({ ok: true });
});

/* Staff and complaints */
admin.get('/staff', async (req, res) => res.json(req.property.staff));
const staffRule = z.object({ name: text('name', 80), role: text('job', 60), phone });
admin.post('/staff', async (req, res) => {
  const b = check(staffRule, req.body);
  const staffId = newId();
  await changeProperty(req.property, ({ staff }) => {
    if (staff.length >= 200) throw bad('Up to 200 staff can be added.');
    return { staff: [...staff, { id: staffId, ...b }] };
  });
  res.status(201).json({ id: staffId });
});
admin.put('/staff/:id', async (req, res) => {
  const staffId = idFrom(req);
  const b = check(staffRule, req.body);
  await changeProperty(req.property, ({ staff }) => {
    if (!staff.some((s) => s.id === staffId)) throw missing('Staff member not found.');
    return { staff: staff.map((s) => (s.id === staffId ? { ...s, ...b } : s)) };
  });
  res.json({ ok: true });
});
admin.delete('/staff/:id', async (req, res) => {
  const staffId = idFrom(req);
  await changeProperty(req.property, async (p, t) => {
    if (!p.staff.some((s) => s.id === staffId)) throw missing('Staff member not found.');
    const theirs = await t.get(inside(p, 'complaints').where('staff_id', '==', staffId).where('open', '==', true).limit(1));
    if (!theirs.empty) throw clash('This person still has open complaints. Assign those to someone else first.');
    return { staff: p.staff.filter((s) => s.id !== staffId) };
  });
  res.json({ ok: true });
});

const complaintView = (c) => ({ id: c.id, number: `C-${c.number}`, raisedBy: c.raised_by, phone: c.phone ?? null, viaLink: !!c.via_link, kind: c.kind, category: c.category, place: c.place, description: c.description, hasPhoto: !!c.photo, urgent: c.urgent, status: c.status, staffId: c.staff_id, staff: c.staff, createdAt: c.created_at });
/* Food, for PGs only */
const pgOnly = (req, _res, next) => { if (req.property.type !== 'pg') throw missing('Food is only for PGs and hostels.'); next(); };
admin.get('/food', pgOnly, async (req, res) => res.json(await foodBoard(req.property)));
admin.put('/food', pgOnly, async (req, res) => { await setUpFood(req.property, check(setupRule, req.body)); res.json({ ok: true }); });

/* Public link. Anyone with it can send a complaint to this property, so a new one can replace it. */
async function replaceLink(p, token) {
  await db.runTransaction(async (t) => {
    const { public_token: old } = await get(propertyRef(p), t);
    if (old) t.delete(publicLinkRef(old));
    if (token) t.create(publicLinkRef(token), { property_id: p.id });
    t.update(propertyRef(p), { public_token: token });
  });
}
admin.get('/public-link', (req, res) => res.json({ token: req.property.public_token ?? null }));
admin.post('/public-link', async (req, res) => {
  const token = crypto.randomBytes(16).toString('base64url');
  await replaceLink(req.property, token);
  res.status(201).json({ token });
});
admin.delete('/public-link', async (req, res) => { await replaceLink(req.property, null); res.json({ ok: true }); });

const complaintsOf = (p) => inside(p, 'complaints');
const oneComplaint = async (req) => { const c = await get(complaintsOf(req.property).doc(String(idFrom(req)))); if (!c) throw missing('Complaint not found.'); return c; };
// The latest 300, and every open one however old it is.
admin.get('/complaints', async (req, res) => {
  const [recent, open] = await Promise.all([complaintsOf(req.property).orderBy('created_at', 'desc').limit(300).get(), complaintsOf(req.property).where('open', '==', true).get()]);
  const all = new Map([...rows(open), ...rows(recent)].map((c) => [c.id, c]));
  res.json([...all.values()].sort((a, b) => b.number - a.number).map(complaintView));
});
admin.get('/complaints/:id', async (req, res) => {
  const c = await oneComplaint(req);
  res.json({ ...complaintView(c), history: [...c.events].reverse() });
});
admin.get('/complaints/:id/photo', async (req, res) => {
  const c = await oneComplaint(req);
  if (!c.photo) throw missing('There is no photo.');
  await new Promise((ok, no) => { res.sendFile(c.photo, photoOptions, (e) => (e && !res.headersSent ? no(missing('The photo is missing.')) : ok())); });
});
// New -> Assigned -> In progress -> Done, and Done can be reopened.
const STEPS = { Assigned: ['In progress', 'Work started'], 'In progress': ['Done', 'Marked as done'], Done: ['Assigned', 'Reopened'] };
admin.patch('/complaints/:id', async (req, res) => {
  const b = check(z.object({ staffId: id.optional(), status: z.enum(['Assigned', 'In progress', 'Done']).optional() }), req.body);
  const ref = complaintsOf(req.property).doc(String(idFrom(req)));
  await db.runTransaction(async (t) => {
    const c = await get(ref, t);
    if (!c) throw missing('Complaint not found.');
    const change = {};
    const notes = [];
    if (b.staffId && b.staffId !== c.staff_id) {
      const s = (await get(propertyRef(req.property), t)).staff.find((x) => x.id === b.staffId);
      if (!s) throw bad('Choose a person.');
      Object.assign(change, { staff_id: s.id, staff: s.name });
      if (c.status === 'New') change.status = 'Assigned';
      notes.push(`Assigned to ${s.name}`);
    }
    if (b.status) {
      if (c.status === 'New' && !change.staff_id) throw bad('Assign someone first.');
      const [next, note] = STEPS[change.status ?? c.status];
      if (next !== b.status) throw clash('This complaint has changed. Refresh and try again.');
      change.status = next;
      notes.push(note);
    }
    if (!notes.length) return;
    const open = (change.status ?? c.status) !== 'Done';
    const at = new Date().toISOString();
    t.update(ref, { ...change, open, events: [...c.events, ...notes.map((x) => ({ text: x, at }))] });
    if (open !== c.open) t.update(propertyRef(req.property), { open_complaints: increment(open ? 1 : -1) });
  });
  res.json({ ok: true });
});
