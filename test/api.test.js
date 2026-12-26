import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret';
process.env.TZ = 'Asia/Kolkata';
process.env.FIRESTORE_MEMORY = process.env.FIRESTORE_EMULATOR_HOST ? '' : 'true';
process.env.UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'spicyspace-'));

const { app } = await import('../src/app.js');
const { db, foodDays, get, inside, loginRef, properties, rows, users } = await import('../src/db.js');
const { seed } = await import('../src/sample-data.js');
const { outbox } = await import('../src/services/messaging.js');
const { blockUnpaid } = await import('../src/services/blocking.js');
const { deleteOldFood } = await import('../src/services/food.js');
const { runReminders } = await import('../src/services/reminders.js');
const { setUpSuperAdmin } = await import('../src/services/super-admin.js');
const { settle } = await import('../src/services/money.js');
const { addDays, addMonths, thisMonth, today } = await import('../src/dates.js');

let server; let base;
const tokens = {};
const ids = {};
let hotel;
async function call(method, url, body, token, headers = {}) {
  const form = body instanceof FormData;
  const res = await fetch(base + url, { method, headers: { ...(body && !form && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }), ...headers }, body: form ? body : body && JSON.stringify(body) });
  const type = res.headers.get('content-type') ?? '';
  return { status: res.status, body: type.includes('json') ? await res.json() : await res.arrayBuffer() };
}
const ok = async (...a) => { const r = await call(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]} -> ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const fails = async (status, ...a) => { const r = await call(...a); assert.equal(r.status, status, `${a[0]} ${a[1]} -> ${JSON.stringify(r.body)}`); return r.body.error; };
const login = async (email, password = 'demo1234') => (await ok('POST', '/auth/login', { login: email, password })).accounts[0].token;
const lastCode = (to) => outbox.findLast((m) => m.to === to).message.match(/\d{6}/)[0];
const freeUnit = async (token, headers) => (await ok('GET', '/admin/rooms', null, token, headers)).flatMap((r) => r.units.map((u) => ({ ...u, price: r.price, room: r }))).find((u) => !u.stayId);

before(async () => {
  if (process.env.FIRESTORE_EMULATOR_HOST) for (const c of await db.listCollections()) await db.recursiveDelete(c);
  await seed();
  for (const p of rows(await properties.get())) ids[p.name] = p.id;
  hotel = ids['Hotel Meridian Court'];
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
  tokens.super = await login('super@example.com');
  tokens.pg = await login('joseph.mathew@example.com');
  tokens.hotel = await login('prakash.singh@example.com');
  tokens.apt = await login('sanjay.bhat@example.com');
});
after(async () => { server.close(); await db.terminate(); });

test('payments clear the oldest bill first', () => {
  const bills = [{ due_date: '2026-01-05', period: '2026-01', amount: 100 }, { due_date: '2026-02-05', period: '2026-02', amount: 100 }];
  const m = settle(bills, 150, '2026-02-01');
  assert.equal(m.balance, 50); assert.equal(m.dueDate, '2026-02-05'); assert.equal(m.status, 'Part paid');
  assert.equal(settle(bills, 50, '2026-02-01').status, 'Overdue');
  assert.equal(settle(bills, 200, '2026-03-01').status, 'Paid');
});

test('sign in with a mobile number and OTP', async () => {
  assert.match(await fails(404, 'POST', '/auth/otp', { phone: '9999999999' }), /not registered/);
  await fails(400, 'POST', '/auth/otp', { phone: '123' });
  await ok('POST', '/auth/otp', { phone: '+91 12345 10004' });
  await fails(429, 'POST', '/auth/otp', { phone: '1234510004' });
  const good = lastCode('1234510004');
  await fails(400, 'POST', '/auth/otp/verify', { phone: '1234510004', code: good === '000000' ? '111111' : '000000' });
  const s = await ok('POST', '/auth/otp/verify', { phone: '1234510004', code: good });
  assert.equal(s.accounts.length, 1); assert.equal(s.accounts[0].user.role, 'user');
  tokens.user = s.accounts[0].token;
  await fails(400, 'POST', '/auth/otp/verify', { phone: '1234510004', code: good }); // works once only
});

test('an OTP stops working after five wrong tries', async () => {
  await ok('POST', '/auth/otp', { phone: '1234510001' });
  const good = lastCode('1234510001'); const wrong = good === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i += 1) await fails(400, 'POST', '/auth/otp/verify', { phone: '1234510001', code: wrong });
  assert.match(await fails(400, 'POST', '/auth/otp/verify', { phone: '1234510001', code: good }), /Too many/);
});

test('forgot password changes it and signs out other devices', async () => {
  const email = 'savio.dsouza@example.com';
  const old = await login(email);
  await ok('POST', '/auth/forgot', { email: 'nobody@example.com' });
  await ok('POST', '/auth/forgot', { email });
  await ok('POST', '/auth/reset', { email, code: lastCode(email), password: 'new-password' });
  await fails(401, 'GET', '/auth/me', null, old);
  await fails(401, 'POST', '/auth/login', { login: email, password: 'demo1234' });
  await login(email, 'new-password');
});

test('each role stays in its own area', async () => {
  await fails(401, 'GET', '/admin/rooms');
  await fails(401, 'GET', '/admin/rooms', null, 'rubbish');
  await fails(403, 'GET', '/admin/rooms', null, tokens.user);
  await fails(403, 'GET', '/super/dashboard', null, tokens.pg);
  await fails(403, 'GET', '/user/home', null, tokens.pg);
  await fails(404, 'GET', '/admin/rooms', null, tokens.super);
  const [hotelRoom] = await ok('GET', '/admin/rooms', null, tokens.hotel);
  await fails(404, 'DELETE', `/admin/rooms/${hotelRoom.id}`, null, tokens.pg);
  await fails(400, 'POST', '/admin/stays', { unitIds: [hotelRoom.units[0].id], name: 'X', phone: '1234598765', fromDate: today(), mode: 'UPI' }, tokens.pg);
  // An admin cannot reach another property by sending the super admin's header.
  assert.equal((await ok('GET', '/admin/property', null, tokens.pg, { 'x-property-id': String(hotel) })).type, 'pg');
  assert.equal((await ok('GET', '/admin/property', null, tokens.super, { 'x-property-id': String(hotel) })).type, 'hotel');
});

test('the super admin adds, blocks and releases an account', async () => {
  const b = { type: 'pg', name: 'Test PG', city: 'Mysuru', admin: 'Test Admin', phone: '1234577777', email: 'test.admin@example.com', password: 'longenough' };
  await fails(400, 'POST', '/super/properties', { ...b, password: 'short' }, tokens.super);
  const { id } = await ok('POST', '/super/properties', b, tokens.super);
  assert.match(await fails(409, 'POST', '/super/properties', b, tokens.super), /already added/);
  const t = await login(b.email, b.password);
  assert.deepEqual((await ok('GET', '/admin/room-types', null, t)).map((x) => x.capacity), [1, 2, 3]);
  const fee = async () => (await ok('GET', '/super/payments', null, tokens.super)).rows.find((x) => x.id === id);
  assert.equal((await fee()).fee, 1499); assert.equal((await fee()).status, 'Due'); assert.equal((await fee()).dueDate, addDays(today(), 7));
  await ok('PATCH', `/super/properties/${id}`, { active: false }, tokens.super);
  assert.equal((await fee()).fee, 1499); // what was due stays due
  assert.match(await fails(403, 'GET', '/admin/rooms', null, t), /blocked/);
  assert.match(await fails(403, 'POST', '/auth/login', { login: b.email, password: b.password }), /blocked/);
  await ok('PATCH', `/super/properties/${id}`, { active: true }, tokens.super);
  await ok('GET', '/admin/rooms', null, t);
  assert.equal((await fee()).fee, 1499);
});

test('the super admin records app fees and changes a fee', async () => {
  const m = thisMonth();
  const pay = (await ok('GET', '/super/payments', null, tokens.super)).rows.find((x) => x.id === hotel);
  assert.equal(pay.balance, 2999);
  const b = { propertyId: hotel, month: m, mode: 'UPI', paidOn: today() };
  await fails(400, 'POST', '/super/payments', { ...b, amount: 3000 }, tokens.super);
  await ok('POST', `/super/properties/${hotel}/remind`, { month: m }, tokens.super);
  await ok('POST', '/super/payments', { ...b, amount: 1000 }, tokens.super);
  const before = await ok('GET', '/super/dashboard', null, tokens.super);
  await ok('POST', '/super/payments', { ...b, amount: 1999 }, tokens.super);
  const now = await ok('GET', '/super/dashboard', null, tokens.super);
  assert.equal(now.totals.collected - before.totals.collected, 1999);
  assert.equal(before.totals.pending - now.totals.pending, 1999);
  assert.equal(now.months.length, 6);
  await fails(400, 'POST', '/super/payments', { ...b, amount: 1 }, tokens.super);
  await ok('PATCH', `/super/properties/${hotel}`, { fee: 3500 }, tokens.super);
  const grid = async (month) => (await ok('GET', `/super/payments?month=${month}`, null, tokens.super)).rows.find((x) => x.id === hotel);
  assert.equal((await grid(m)).fee, 3500); assert.equal((await grid(addMonths(m, -1))).fee, 2999);
});

test('a PG bed: book, part pay, pay, mark vacant', async () => {
  const t = tokens.pg; const u = await freeUnit(t);
  const b = { unitIds: [u.id], name: 'Asha Menon', phone: '1234588888', email: 'asha@example.com', password: 'asha-password', fromDate: today(), deposit: 5000, paid: 1000, mode: 'UPI' };
  await fails(400, 'POST', '/admin/stays', { ...b, paid: u.price + 1 }, t);
  await fails(400, 'POST', '/admin/stays', { ...b, fromDate: addDays(today(), 1) }, t);
  const { stayIds: [id] } = await ok('POST', '/admin/stays', b, t);
  await fails(409, 'POST', '/admin/stays', { ...b, phone: '1234588889', email: '' }, t);
  let s = await ok('GET', `/admin/stays/${id}`, null, t);
  assert.equal(s.balance, u.price - 1000); assert.equal(s.deposit, 5000); assert.notEqual(s.status, 'Overdue');
  const home = await ok('GET', '/user/home', null, await login('asha@example.com', 'asha-password'));
  assert.equal(home.home, s.place);
  await fails(400, 'POST', `/admin/stays/${id}/payments`, { amount: s.balance + 1, mode: 'Cash' }, t);
  await ok('POST', `/admin/stays/${id}/remind`, {}, t);
  assert.match(outbox.at(-1).message, /Asha Menon/);
  const spentBefore = (await ok('GET', '/admin/dashboard', null, t)).totals.received;
  await ok('POST', `/admin/stays/${id}/payments`, { amount: s.balance, mode: 'Cash' }, t);
  assert.equal((await ok('GET', '/admin/dashboard', null, t)).totals.received - spentBefore, s.balance);
  s = await ok('GET', `/admin/stays/${id}`, null, t);
  assert.equal(s.status, 'Paid'); assert.equal(s.history.length, 3);
  await fails(409, 'DELETE', `/admin/rooms/${u.room.id}`, null, t);
  await ok('POST', `/admin/stays/${id}/end`, {}, t);
  await fails(401, 'POST', '/auth/login', { login: 'asha@example.com', password: 'asha-password' });
  await ok('POST', '/admin/stays', { ...b, paid: 0, password: '' }, t); // the same person comes back
  await login('asha@example.com', 'asha-password');
});

test('two bookings for the same bed at the same moment', async () => {
  const u = await freeUnit(tokens.pg);
  const go = (n) => call('POST', '/admin/stays', { unitIds: [u.id], name: `Person ${n}`, phone: `123456666${n}`, fromDate: today(), mode: 'UPI' }, tokens.pg);
  assert.deepEqual((await Promise.all([go(1), go(2), go(3)])).map((r) => r.status).sort(), [201, 409, 409]);
});

test('two payments at the same moment never pass the balance', async () => {
  const list = (await ok('GET', '/admin/schedule', null, tokens.apt)).people;
  const s = list.find((x) => x.balance > 0);
  const go = () => call('POST', `/admin/stays/${s.id}/payments`, { amount: s.balance, mode: 'UPI' }, tokens.apt);
  assert.deepEqual((await Promise.all([go(), go()])).map((r) => r.status).sort(), [201, 400]);
});

test('a hotel bill is the nightly price times the nights', async () => {
  const t = tokens.hotel; const u = await freeUnit(t);
  const b = { unitIds: [u.id], name: 'Guest One', phone: '1234599999', fromDate: today(), checkoutDate: addDays(today(), 3), paid: 0, mode: 'Card' };
  await fails(400, 'POST', '/admin/stays', { ...b, checkoutDate: today() }, t);
  await fails(400, 'POST', '/admin/stays', { ...b, checkoutDate: undefined }, t);
  const { stayIds: [id] } = await ok('POST', '/admin/stays', b, t);
  const s = await ok('GET', `/admin/stays/${id}`, null, t);
  assert.equal(s.charged, u.price * 3); assert.equal(s.dueDate, addDays(today(), 3));
  await ok('POST', `/admin/stays/${id}/end`, {}, t);
  const left = (await ok('GET', '/admin/schedule', null, t)).people.find((x) => x.id === id);
  assert.equal(left.balance, u.price * 3); // still owed after leaving
});

test('rent for missed months is added by itself', async () => {
  const t = tokens.apt; const u = await freeUnit(t);
  const { stayIds: [id] } = await ok('POST', '/admin/stays', { unitIds: [u.id], name: 'Long Stay', phone: '1234544444', fromDate: `${addMonths(thisMonth(), -2)}-10`, mode: 'UPI' }, t);
  const s = await ok('GET', `/admin/stays/${id}`, null, t);
  assert.equal(s.charged, u.price * 3); assert.equal(s.status, 'Overdue');
  assert.equal(s.charges.at(-1).dueDate, `${addMonths(thisMonth(), -2)}-10`);
});

test('floors, types and rooms', async () => {
  const t = tokens.pg;
  const floor = (await ok('POST', '/admin/floors', { name: 'Fourth floor' }, t)).id;
  await fails(409, 'POST', '/admin/floors', { name: 'fourth floor' }, t);
  const type = (await ok('POST', '/admin/room-types', { name: 'Four sharing', capacity: 4, price: 6000 }, t)).id;
  await fails(400, 'POST', '/admin/room-types', { name: 'Huge', capacity: 11, price: 6000 }, t);
  const room = (await ok('POST', '/admin/rooms', { number: '401', floorId: floor, typeId: type, price: 6200 }, t)).id;
  await fails(409, 'POST', '/admin/rooms', { number: '401', floorId: floor, typeId: type, price: 6200 }, t);
  const r = (await ok('GET', '/admin/rooms', null, t)).find((x) => x.id === room);
  assert.deepEqual(r.units.map((u) => u.label), ['A', 'B', 'C', 'D']);
  await fails(409, 'DELETE', `/admin/floors/${floor}`, null, t);
  await fails(409, 'DELETE', `/admin/room-types/${type}`, null, t);
  await ok('DELETE', `/admin/rooms/${room}`, null, t);
  await ok('DELETE', `/admin/room-types/${type}`, null, t);
  await ok('DELETE', `/admin/floors/${floor}`, null, t);
});

test('a room with past payments is hidden, not erased, and its number can be reused', async () => {
  const t = tokens.pg;
  const floor = (await ok('POST', '/admin/floors', { name: 'Annexe' }, t)).id;
  const type = (await ok('GET', '/admin/room-types', null, t))[0].id;
  const room = (await ok('POST', '/admin/rooms', { number: 'X1', floorId: floor, typeId: type, price: 4000 }, t)).id;
  const unit = (await ok('GET', '/admin/rooms', null, t)).find((x) => x.id === room).units[0];
  const { stayIds: [id] } = await ok('POST', '/admin/stays', { unitIds: [unit.id], name: 'Short Stay', phone: '1234533333', fromDate: today(), paid: 4000, mode: 'UPI' }, t);
  await ok('POST', `/admin/stays/${id}/end`, {}, t);
  const was = (await ok('GET', '/admin/dashboard', null, t)).totals.received;
  await ok('DELETE', `/admin/rooms/${room}`, null, t);
  assert.equal((await ok('GET', '/admin/dashboard', null, t)).totals.received, was);
  const again = (await ok('POST', '/admin/rooms', { number: 'X1', floorId: floor, typeId: type, price: 4000 }, t)).id;
  await ok('DELETE', `/admin/rooms/${again}`, null, t);
  await ok('DELETE', `/admin/floors/${floor}`, null, t);
});

test('expenses change the month total', async () => {
  const t = tokens.pg; const was = (await ok('GET', '/admin/expenses', null, t)).total;
  const { id } = await ok('POST', '/admin/expenses', { spentOn: today(), category: 'Repairs', amount: 750, note: 'Pipe', mode: 'Cash' }, t);
  await fails(400, 'POST', '/admin/expenses', { spentOn: today(), category: 'Booking commission', amount: 750, mode: 'Cash' }, t);
  assert.equal((await ok('GET', '/admin/expenses', null, t)).total, was + 750);
  await fails(404, 'DELETE', `/admin/expenses/${id}`, null, tokens.hotel);
  await ok('DELETE', `/admin/expenses/${id}`, null, t);
});

test('a resident raises a complaint with a photo and the admin finishes it', async () => {
  const home = await ok('GET', '/user/home', null, tokens.user);
  const form = (over = {}, file) => { const f = new FormData(); for (const [k, v] of Object.entries({ kind: 'Repair', category: 'Plumbing', place: home.places[0], description: 'Tap leaks', urgent: 'true', ...over })) f.set(k, v); if (file) f.set('photo', new Blob([file], { type: 'image/png' }), 'a.png'); return f; };
  await fails(400, 'POST', '/user/complaints', form({ place: 'Room 999' }), tokens.user);
  await fails(400, 'POST', '/user/complaints', form({}, '<script>alert(1)</script>'), tokens.user);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const { number } = await ok('POST', '/user/complaints', form({}, png), tokens.user);
  assert.equal(number, 'C-106');
  const t = tokens.pg;
  const c = (await ok('GET', '/admin/complaints', null, t)).find((x) => x.number === number);
  assert.equal(c.hasPhoto, true); assert.equal(c.urgent, true);
  assert.equal((await ok('GET', `/admin/complaints/${c.id}/photo`, null, t)).byteLength, png.length);
  await fails(404, 'GET', `/admin/complaints/${c.id}/photo`, null, tokens.hotel);
  await fails(400, 'PATCH', `/admin/complaints/${c.id}`, { status: 'In progress' }, t);
  const staffId = (await ok('POST', '/admin/staff', { name: 'New Plumber', role: 'Plumber', phone: '12345 81234' }, t)).id;
  await ok('PATCH', `/admin/complaints/${c.id}`, { staffId }, t);
  await fails(409, 'DELETE', `/admin/staff/${staffId}`, null, t);
  await fails(409, 'PATCH', `/admin/complaints/${c.id}`, { status: 'Done' }, t);
  for (const status of ['In progress', 'Done', 'Assigned', 'In progress', 'Done']) await ok('PATCH', `/admin/complaints/${c.id}`, { status }, t);
  const full = await ok('GET', `/admin/complaints/${c.id}`, null, t);
  assert.equal(full.status, 'Done'); assert.equal(full.history.length, 7);
  await ok('DELETE', `/admin/staff/${staffId}`, null, t);
});

test('complaints sent together get different numbers', async () => {
  const home = await ok('GET', '/user/home', null, tokens.user);
  const send = () => { const f = new FormData(); for (const [k, v] of Object.entries({ kind: 'Request', category: 'Other', place: home.places[0], description: 'Hello' })) f.set(k, v); return ok('POST', '/user/complaints', f, tokens.user); };
  const n = await Promise.all([send(), send(), send(), send()]);
  assert.equal(new Set(n.map((x) => x.number)).size, 4);
});

test('the scheduler reminds on the right days and only once', async () => {
  const t = tokens.pg;
  const save = { enabled: true, dueDay: 10, offsets: ['before', 'on', 'after'], time: '09:30', channel: 'SMS', message: '{name} pay {amount} for {room} by {date}' };
  await fails(400, 'PUT', '/admin/schedule', { ...save, dueDay: 31 }, t);
  await ok('PUT', '/admin/schedule', save, t);
  const people = (await ok('GET', '/admin/schedule', null, t)).people.filter((x) => !x.endedOn);
  const next = addMonths(thisMonth(), 1);
  for (const p of rows(await properties.get())) if (p.name !== 'Greenleaf PG') await properties.doc(String(p.id)).update({ remind_at: null });
  await ok('PATCH', `/admin/stays/${people[0].id}`, { remind: false }, t);
  outbox.length = 0;
  assert.equal(await runReminders(`${next}-07`, '09:00'), 0); // too early in the day
  const sent = await runReminders(`${next}-07`, '09:30'); // three days before the next due date
  assert.equal(sent, people.length - 1);
  assert.equal(await runReminders(`${next}-07`, '09:31'), 0);
  assert.ok(outbox.every((m) => m.channel === 'SMS' && /pay ₹[\d,]+ for Room/.test(m.message)));
  assert.equal(await runReminders(`${next}-08`, '09:30') < sent, true);
});

test('the saved totals match the payments, expenses and complaints behind them', async () => {
  for (const p of rows(await properties.get())) {
    const [payments, expenses, months, complaints, stays, layout] = await Promise.all([...['payments', 'expenses', 'months', 'complaints', 'stays'].map((n) => inside(p, n).get()), inside(p, 'layout').doc('rooms').get()]);
    const add = (list, key) => { const out = {}; for (const x of rows(list)) out[x[key].slice(0, 7)] = (out[x[key].slice(0, 7)] ?? 0) + x.amount; return out; };
    const saved = (key) => Object.fromEntries(months.docs.filter((d) => d.data()[key]).map((d) => [d.id, d.data()[key]]));
    assert.deepEqual(saved('received'), add(payments, 'paid_on'), p.name);
    assert.deepEqual(saved('expenses'), add(expenses, 'spent_on'), p.name);
    assert.equal(p.open_complaints, rows(complaints).filter((c) => c.status !== 'Done').length);
    const paid = {}; for (const x of rows(payments)) paid[x.stay_id] = (paid[x.stay_id] ?? 0) + x.amount;
    for (const s of rows(stays)) { assert.equal(s.paid, paid[s.id] ?? 0); assert.equal(s.listed, !s.ended_on || s.charges.reduce((n, c) => n + c.amount, 0) > s.paid); }
    // Everyone staying is in exactly one place, and their login knows it.
    const inRooms = (layout.data()?.rooms ?? []).flatMap((r) => r.units).filter((u) => u.stay_id);
    assert.deepEqual(inRooms.map((u) => u.stay_id).sort(), rows(stays).filter((s) => !s.ended_on).map((s) => s.id).sort());
    for (const s of rows(stays).filter((x) => !x.ended_on)) assert.ok((await get(users.doc(String(s.user_id)))).open_stays.includes(s.id));
  }
});

test('unpaid accounts are blocked in the next month and open again when paid', async () => {
  const id = ids['Sai Krupa Ladies PG'];
  const month = thisMonth(); const last = addMonths(month, -1);
  const account = async () => (await ok('GET', '/super/properties', null, tokens.super)).find((x) => x.id === id);
  const pay = (m, amount) => ok('POST', '/super/payments', { propertyId: id, month: m, amount, mode: 'UPI', paidOn: today() }, tokens.super);
  assert.equal((await ok('GET', '/super/settings', null, tokens.super)).autoBlock, true);
  await ok('PUT', '/super/settings', { autoBlock: false }, tokens.super);
  assert.deepEqual(await blockUnpaid('2099-01-01'), []);
  await ok('PUT', '/super/settings', { autoBlock: true }, tokens.super);
  assert.deepEqual(await blockUnpaid(), []); // starts with the next day's check
  // Hotel Meridian owes this month only, so it stays open.
  assert.deepEqual(await blockUnpaid('2099-01-02'), ['Sai Krupa Ladies PG']);
  assert.equal((await account()).blockedFor, 'unpaid');
  await fails(403, 'POST', '/auth/login', { login: 'padma.reddy@example.com', password: 'demo1234' });
  assert.match(await fails(403, 'POST', '/auth/otp', { phone: '1234540001' }), /Contact your admin/);
  // A release by hand lasts until the next month even while the fee is unpaid.
  await ok('PATCH', `/super/properties/${id}`, { active: true }, tokens.super);
  await login('padma.reddy@example.com');
  assert.deepEqual(await blockUnpaid('2099-01-03'), []);
  await properties.doc(String(id)).update({ released_month: last });
  assert.equal((await blockUnpaid('2099-01-04')).length, 1);
  assert.equal((await pay(last, 1000)).released, false);
  assert.equal((await pay(last, 499)).released, true);
  assert.equal((await account()).active, true);
  // One blocked by hand stays blocked until it is released by hand.
  await ok('PATCH', `/super/properties/${id}`, { active: false }, tokens.super);
  assert.equal((await pay(month, 1499)).released, false);
  assert.equal((await account()).blockedFor, 'manual');
  await ok('PATCH', `/super/properties/${id}`, { active: true }, tokens.super);
});

test('staff have a mobile number that can be changed', async () => {
  const t = tokens.apt;
  await fails(400, 'POST', '/admin/staff', { name: 'Ravi', role: 'Guard' }, t);
  const { id } = await ok('POST', '/admin/staff', { name: 'Ravi', role: 'Guard', phone: '+91 12345 82222' }, t);
  await ok('PUT', `/admin/staff/${id}`, { name: 'Ravi K', role: 'Guard', phone: '1234583333' }, t);
  await fails(404, 'PUT', `/admin/staff/${id}`, { name: 'Ravi K', role: 'Guard', phone: '1234583333' }, tokens.hotel);
  assert.deepEqual((await ok('GET', '/admin/staff', null, t)).at(-1), { id, name: 'Ravi K', role: 'Guard', phone: '1234583333' });
});

test('the public link sends complaints to its own property only', async () => {
  const t = tokens.apt;
  assert.equal((await ok('GET', '/admin/public-link', null, t)).token, null);
  const { token } = await ok('POST', '/admin/public-link', {}, t);
  const form = await ok('GET', `/public/complaints/${token}`);
  assert.equal(form.property.name, 'Lakeview Residency'); assert.ok(form.places.includes('Flat A-101')); assert.ok(!form.places.some((p) => p.startsWith('Room')));
  assert.ok(!JSON.stringify(form).match(/12345/)); // nothing about the people living there
  const send = (key, over = {}) => { const f = new FormData(); for (const [k, v] of Object.entries({ name: 'Visitor One', phone: '12345 84444', kind: 'Complaint', category: 'Lift', place: 'Flat A-101', description: 'Lift is slow', ...over })) f.set(k, v); return call('POST', `/public/complaints/${key}`, f); };
  assert.equal((await send(token, { place: 'Room 101' })).status, 400);
  assert.equal((await send(token, { phone: '12' })).status, 400);
  assert.equal((await send(token, { name: '' })).status, 400);
  const sent = await send(token); assert.equal(sent.status, 201);
  const mine = (await ok('GET', '/admin/complaints', null, t))[0];
  assert.equal(mine.number, sent.body.number); assert.equal(mine.phone, '1234584444'); assert.equal(mine.viaLink, true);
  assert.ok(!(await ok('GET', '/admin/complaints', null, tokens.pg)).some((c) => c.raisedBy === 'Visitor One'));
  // A new link replaces the old one, and it can be turned off.
  const next = (await ok('POST', '/admin/public-link', {}, t)).token;
  await fails(404, 'GET', `/public/complaints/${token}`); assert.equal((await send(token)).status, 404);
  await ok('GET', `/public/complaints/${next}`);
  await ok('PATCH', `/super/properties/${ids['Lakeview Residency']}`, { active: false }, tokens.super);
  assert.equal((await send(next)).status, 403);
  await ok('PATCH', `/super/properties/${ids['Lakeview Residency']}`, { active: true }, tokens.super);
  await ok('DELETE', '/admin/public-link', null, t);
  await fails(404, 'GET', `/public/complaints/${next}`);
  await fails(404, 'GET', '/public/complaints/..%2F..');
});

test('the public link finds a resident by mobile number, only at their own property', async () => {
  const link = async (t) => (await ok('POST', '/admin/public-link', {}, t)).token;
  const pg = await link(tokens.pg); const apt = await link(tokens.apt);
  const { people: [me] } = await ok('POST', `/public/complaints/${pg}/person`, { phone: '+91 12345 10004' });
  assert.equal(me.name, 'Farhan'); assert.match(me.home, /^Room .* bed/); assert.equal(me.food.length, 2);
  assert.ok(!JSON.stringify(me).includes('12345')); assert.equal(me.places.filter((x) => x.startsWith('Room')).length, 1);
  await fails(404, 'POST', `/public/complaints/${apt}/person`, { phone: '1234510004' }); // stays at the PG, not here
  await fails(404, 'POST', `/public/complaints/${pg}/person`, { phone: '1234500001' }); // an admin
  await fails(400, 'POST', `/public/complaints/${pg}/person`, { phone: '12' });
  assert.equal((await ok('POST', `/public/complaints/${apt}/person`, { phone: '1234530001' })).people[0].food, null);
  const f = new FormData(); for (const [k, v] of Object.entries({ phone: '1234510004', name: 'Not My Name', kind: 'Repair', category: 'Plumbing', place: me.places[0], description: 'Tap' })) f.set(k, v);
  await ok('POST', `/public/complaints/${pg}`, f);
  const [c] = await ok('GET', '/admin/complaints', null, tokens.pg);
  assert.equal(c.raisedBy, 'Farhan Ali'); assert.equal(c.place, me.places[0]);
});

test('residents choose meals and the admin sees who and how many', async () => {
  const t = tokens.pg; const tomorrow = addDays(today(), 1);
  const { token } = await ok('POST', '/admin/public-link', {}, t);
  const board = async () => (await ok('GET', '/admin/food', null, t)).days;
  assert.deepEqual((await board()).map((d) => d.date), [today(), tomorrow]);
  const night = async () => (await board())[1].meals[2];
  const choose = (eat, over = {}) => call('PUT', `/public/complaints/${token}/food`, { phone: '1234510001', date: tomorrow, meal: 'night', eat, ...over });
  assert.equal((await choose(false)).status, 200);
  const before = await night();
  const r = await choose(true);
  assert.equal(r.body.food[1].meals[2].eat, true);
  const after = await night();
  assert.equal(after.yes, before.yes + 1); assert.equal(after.no, before.no - 1);
  const day = (await board())[1];
  assert.equal(after.yes + after.no + after.waiting, day.people.length);
  const karan = day.people.find((x) => x.phone === '1234510001');
  assert.equal(karan.eat.night, true); assert.match(karan.place, /^Room 101, bed/);
  assert.equal((await choose(true, { date: addDays(today(), 2) })).status, 400);
  assert.equal((await choose(true, { date: addDays(today(), -1) })).status, 400);
  assert.equal((await choose(true, { phone: '9999999999' })).status, 404);
  assert.equal((await ok('PUT', '/user/food', { date: tomorrow, meal: 'morning', eat: false }, tokens.user)).food[1].meals[0].eat, false);
  // The admin sets the menu, what is served and the closing times.
  const menu = { morning: { served: true, text: 'Dosa' }, afternoon: { served: true, text: '' }, night: { served: false, text: '' } };
  await ok('PUT', '/admin/food', { date: tomorrow, menu, closes: { morning: '00:00', afternoon: '23:59', night: '00:00' } }, t);
  assert.match((await choose(true)).body.error, /not served/);
  assert.match((await choose(true, { date: today(), meal: 'morning' })).body.error, /time to choose/);
  assert.equal((await choose(false, { meal: 'morning' })).status, 200); // tomorrow stays open
  assert.equal((await board())[1].meals[0].menu, 'Dosa');
  assert.equal((await board())[1].people.find((x) => x.phone === '1234510001').eat.night, true); // answers are kept
  await fails(404, 'GET', '/admin/food', null, tokens.hotel);
  await fails(403, 'GET', '/admin/food', null, tokens.user);
});

test('a resident chooses a leaving date and it shows on their bed or flat', async () => {
  for (const [t, phone, type] of [[tokens.pg, '1234510001', 'pg'], [tokens.apt, '1234530001', 'apt']]) {
    const { token } = await ok('POST', '/admin/public-link', {}, t);
    const me = async () => (await ok('POST', `/public/complaints/${token}/person`, { phone })).people[0];
    const unit = async (id) => (await ok('GET', '/admin/rooms', null, t)).flatMap((r) => r.units).find((u) => u.stayId === id);
    const { notice, food } = await me();
    assert.equal(notice.days, 30); assert.equal(!!food, type === 'pg');
    const [{ id, leaveOn }] = notice.stays; assert.equal(leaveOn, null);
    const give = (date, over = {}) => call('PUT', `/public/complaints/${token}/notice`, { phone, stayId: id, leaveOn: date, ...over });
    const date = addDays(today(), 30);
    assert.equal((await give(date)).body.notice.stays[0].leaveOn, date);
    assert.equal((await unit(id)).leaving.on, date); assert.equal((await unit(id)).leaving.givenOn, today());
    assert.equal((await ok('GET', `/admin/stays/${id}`, null, t)).leaveOn, date);
    assert.equal((await give(addDays(today(), -1))).status, 400);
    assert.equal((await give(addDays(today(), 400))).status, 400);
    assert.equal((await give('soon')).status, 400);
    const other = (await ok('GET', '/admin/schedule', null, t)).people.find((x) => x.id !== id && !x.endedOn);
    assert.equal((await give(date, { stayId: other.id })).status, 404); // not their place
    await fails(404, 'PUT', `/admin/stays/${id}/notice`, { leaveOn: date }, tokens.hotel);
    await ok('PUT', `/admin/stays/${id}/notice`, { leaveOn: addDays(today(), 5) }, t);
    assert.equal((await me()).notice.stays[0].leaveOn, addDays(today(), 5));
    assert.equal((await give(null)).status, 200);
    assert.equal((await unit(id)).leaving, null);
    await ok('PUT', '/admin/notice-days', { days: 45 }, t);
    assert.equal((await me()).notice.days, 45);
    await fails(400, 'PUT', '/admin/notice-days', { days: 500 }, t);
  }
  const { token } = await ok('POST', '/admin/public-link', {}, tokens.hotel);
  const guest = (await ok('GET', '/admin/schedule', null, tokens.hotel)).people.find((x) => !x.endedOn);
  const { people: [me] } = await ok('POST', `/public/complaints/${token}/person`, { phone: guest.phone });
  assert.equal(me.food, null); assert.equal(me.notice, null); // a hotel has complaints only
  await fails(404, 'PUT', `/public/complaints/${token}/notice`, { phone: guest.phone, stayId: guest.id, leaveOn: today() });
});

test('one number can own many properties, and the password decides which open', async () => {
  const add = (over) => call('POST', '/super/properties', { type: 'pg', name: 'Owner PG', admin: 'Many Owner', phone: '1234555555', email: 'many@example.com', password: 'same-password', ...over }, tokens.super);
  assert.equal((await add()).status, 201);
  assert.equal((await add()).status, 409); // the very same property twice
  assert.equal((await add({ type: 'hotel', name: 'Owner Hotel', password: '' })).status, 201); // keeps the same password
  assert.equal((await add({ type: 'apt', name: 'Owner Flats', password: 'other-password' })).status, 201);
  const open = async (login, password) => (await ok('POST', '/auth/login', { login, password })).accounts;
  const names = (list) => list.map((a) => a.user.property.name);
  assert.deepEqual(names(await open('many@example.com', 'same-password')), ['Owner PG', 'Owner Hotel']);
  assert.deepEqual(names(await open('12345 55555', 'other-password')), ['Owner Flats']); // mobile number and password also work
  await fails(401, 'POST', '/auth/login', { login: '1234555555', password: 'wrong-password' });
  await ok('POST', '/auth/otp', { phone: '1234555555' });
  const all = (await ok('POST', '/auth/otp/verify', { phone: '1234555555', code: lastCode('1234555555') })).accounts;
  assert.equal(all.length, 3);
  for (const a of all) assert.equal((await ok('GET', '/admin/property', null, a.token)).name, a.user.property.name);
  // A blocked property is shown but cannot be opened.
  await ok('PATCH', `/super/properties/${all[0].user.property.id}`, { active: false }, tokens.super);
  const [pg, hotel2] = await open('many@example.com', 'same-password');
  assert.equal(pg.blocked, true); assert.equal(pg.token, undefined); assert.ok(hotel2.token);
  // A new password by email covers every property with that email.
  await ok('POST', '/auth/forgot', { email: 'many@example.com' });
  await ok('POST', '/auth/reset', { email: 'many@example.com', code: lastCode('many@example.com'), password: 'brand-new-pass' });
  assert.equal((await open('many@example.com', 'brand-new-pass')).length, 3);
});

test('a mobile number can be used again for residents', async () => {
  const book = async (t, name, phone, over = {}) => ok('POST', '/admin/stays', { unitIds: [(await freeUnit(t)).id], name, phone, fromDate: today(), mode: 'UPI', ...over }, t);
  const phone = '1234500003'; // the apartment admin's own number
  await book(tokens.pg, 'Amma Bhat', phone, { email: 'family@example.com', password: 'family-pass' });
  await book(tokens.pg, 'Appa Bhat', phone);
  await book(tokens.pg, 'amma bhat', phone); // same name: a second place for the same person
  await book(tokens.apt, 'Amma Bhat', phone);
  assert.deepEqual((await ok('POST', '/auth/login', { login: phone, password: 'family-pass' })).accounts.map((a) => a.user.property.name), ['Greenleaf PG']);
  await ok('POST', '/auth/otp', { phone });
  const { accounts } = await ok('POST', '/auth/otp/verify', { phone, code: lastCode(phone) });
  assert.deepEqual(accounts.map((a) => `${a.user.role} ${a.user.property.name}`), ['admin Lakeview Residency', 'user Greenleaf PG', 'user Greenleaf PG', 'user Lakeview Residency']);
  // On the public link the two people choose their name.
  const { token } = await ok('POST', '/admin/public-link', {}, tokens.pg);
  const { people } = await ok('POST', `/public/complaints/${token}/person`, { phone });
  assert.deepEqual(people.map((x) => x.name), ['Amma', 'Appa']); assert.equal(people[0].notice.stays.length, 2);
  const eat = { phone, date: addDays(today(), 1), meal: 'morning', eat: true };
  assert.match(await fails(400, 'PUT', `/public/complaints/${token}/food`, eat), /Choose your name/);
  await ok('PUT', `/public/complaints/${token}/food`, { ...eat, person: people[1].id });
  await fails(404, 'PUT', `/public/complaints/${token}/food`, { ...eat, person: 5 });
  const board = (await ok('GET', '/admin/food', null, tokens.pg)).days[1].people;
  assert.equal(board.find((x) => x.name === 'Appa Bhat').eat.morning, true);
  assert.equal(board.find((x) => x.name === 'Amma Bhat').eat.morning, null);
});

test('a government proof photo is kept as base64 and only the right admin sees it', async () => {
  const t = tokens.pg; const { id } = (await ok('GET', '/admin/schedule', null, t)).people.find((x) => !x.endedOn);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const form = (bytes) => { const f = new FormData(); if (bytes) f.set('photo', new Blob([bytes]), 'a.png'); return f; };
  const path = `/admin/stays/${id}/proof`;
  await fails(404, 'GET', path, null, t);
  await fails(400, 'PUT', path, form(), t);
  await fails(400, 'PUT', path, form('not a photo'), t);
  await fails(400, 'PUT', path, form(Buffer.concat([png, Buffer.alloc(800 * 1024)])), t);
  await ok('PUT', path, form(png), t);
  assert.equal((await ok('GET', path, null, t)).image, `data:image/png;base64,${png.toString('base64')}`);
  assert.equal((await ok('GET', `/admin/stays/${id}`, null, t)).hasProof, true);
  await ok('PUT', path, form(Buffer.concat([png, Buffer.alloc(690 * 1024)])), t); // the largest one still fits in Firestore
  await fails(404, 'GET', path, null, tokens.hotel); await fails(403, 'GET', path, null, tokens.user);
  await ok('DELETE', path, null, t);
  await fails(404, 'GET', path, null, t);
});

test('food records before today are deleted', async () => {
  const old = addDays(today(), -1);
  await foodDays.doc(`1_${old}`).set({ property_id: 1, date: old, choices: {} });
  await foodDays.doc('1_2020-01-01').set({ property_id: 1, date: '2020-01-01', choices: {} });
  assert.equal(await deleteOldFood(), 2);
  const left = (await foodDays.get()).docs.map((d) => d.data().date);
  assert.ok(left.length && left.every((d) => d === today() || d === addDays(today(), 1)));
});

test('the super admin comes from the settings, with only a hash saved', async () => {
  const settings = { name: 'Owner', email: 'Owner@Example.com', password: 'first-password', phone: '' };
  assert.equal(await setUpSuperAdmin({ name: 'x', email: '', password: '', phone: '' }), null);
  await assert.rejects(setUpSuperAdmin({ ...settings, password: 'short' }), /8 characters/);
  await assert.rejects(setUpSuperAdmin({ ...settings, password: '' }), /SUPER_ADMIN_PASSWORD/);
  assert.equal(await setUpSuperAdmin(settings), 'updated'); // takes over the sample account
  await fails(401, 'POST', '/auth/login', { login: 'super@example.com', password: 'demo1234' });
  await fails(404, 'POST', '/auth/otp', { phone: '1234500000' });
  await fails(401, 'GET', '/super/dashboard', null, tokens.super);
  const first = await login('owner@example.com', 'first-password');
  await ok('GET', '/super/dashboard', null, first);
  const supers = rows(await users.where('role', '==', 'super').get());
  assert.equal(supers.length, 1); assert.match(supers[0].password_hash, /^\$2[aby]\$10\$/); assert.ok(!JSON.stringify(supers).includes('first-password'));
  assert.equal(await setUpSuperAdmin(settings), 'unchanged');
  // A password reset in the app survives a restart; a new one in the settings wins.
  await ok('POST', '/auth/forgot', { email: 'owner@example.com' });
  await ok('POST', '/auth/reset', { email: 'owner@example.com', code: lastCode('owner@example.com'), password: 'reset-in-app' });
  assert.equal(await setUpSuperAdmin(settings), 'unchanged');
  await login('owner@example.com', 'reset-in-app');
  assert.equal(await setUpSuperAdmin({ ...settings, email: 'boss@example.com', password: 'second-password', phone: '1234512121' }), 'updated');
  await fails(401, 'POST', '/auth/login', { login: 'owner@example.com', password: 'second-password' });
  await login('boss@example.com', 'second-password');
  await ok('POST', '/auth/otp', { phone: '1234512121' });
  // And on an empty database it is made from nothing.
  const [boss] = rows(await users.where('role', '==', 'super').get());
  for (const ref of [users.doc(String(boss.id)), loginRef('email', boss.email), loginRef('phone', boss.phone)]) await ref.delete();
  assert.equal(await setUpSuperAdmin(settings), 'created');
  await login('owner@example.com', 'first-password');
});

test('a wrong page and broken data give a clear answer', async () => {
  await fails(404, 'GET', '/nothing');
  const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oops' });
  assert.equal(r.status, 400);
  await fails(400, 'GET', '/admin/dashboard?month=2026-13', null, tokens.pg);
});
