import bcrypt from 'bcryptjs';
import { APP_FEE, CATALOG } from './catalog.js';
import { addDays, addMonths, lastMonths, nights, thisMonth, today } from './dates.js';
import { db, foodDays, inside, layoutRef, loginRef, monthRef, newId, properties, users } from './db.js';
import { appMonthRef, missingCharges } from './services/money.js';
import { propertyData } from './services/properties.js';
import { newUser } from './services/users.js';

const PEOPLE = ['Karan Shah', 'Vikram Rao', 'Nikhil Joshi', 'Farhan Ali', 'Dev Patel', 'Suresh Pillai', 'Rahul Verma', 'Manoj Das', 'Arjun Desai', 'Sneha Kulkarni', 'Daniel Fernandes', 'Kavita Reddy', 'Sanjay Bhat', 'Leela Krishnan', 'Harish Gupta', 'Neha Jain'];
const FLOORS = ['Ground floor', 'First floor', 'Second floor', 'Third floor'];
const dot = (n) => n.toLowerCase().replace(/[^a-z]+/g, '.');

// rooms: number, type (1 to 3), how many places are full. feesPaid: months ago that were paid.
const PROPERTIES = [
  { type: 'pg', name: 'Greenleaf PG', city: 'Bengaluru', admin: 'Joseph Mathew', months: 11, feesPaid: [11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0], rooms: '101:3:3 102:2:1 103:1:1 104:3:2 105:2:2 106:1:0 201:2:2 202:3:1 203:2:1 204:2:2 205:1:1 206:3:0 301:3:3 302:2:0 303:2:2 304:1:0', expenses: [38000, 31500, 13800, 4200, 2500, 6400],
    staff: [['Ramesh Kumar', 'Plumber'], ['Imran Sheikh', 'Electrician'], ['Lakshmi Devi', 'Housekeeping'], ['Joseph Mathew', 'Caretaker']],
    complaints: [['Dinner served late', 'Complaint', 'Food and mess', 'Kitchen', 'Done', 2, 72], ['Geyser not heating', 'Repair', 'Electrical', 'Room 203', 'In progress', 1, 26], ['Washing machine not spinning', 'Repair', 'Laundry', 'Laundry', 'Assigned', 3, 24], ['Wi-Fi drops at night', 'Complaint', 'Wi-Fi', 'Room 102', 'New', null, 5], ['Bathroom tap leaking', 'Repair', 'Plumbing', 'Room 301', 'New', null, 2, true]] },
  { type: 'hotel', name: 'Hotel Meridian Court', city: 'Kochi', admin: 'Prakash Singh', months: 11, feesPaid: [11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1], rooms: '101:1:1 102:2:1 103:2:0 104:3:1 105:1:0 106:2:1 201:2:0 202:2:1 203:3:0 204:1:1 205:2:1 206:2:0 301:3:1 302:2:1 303:1:0 304:2:1', expenses: [165000, 71500, 61000, 53500, 38000, 22000],
    staff: [['Anil Thomas', 'AC technician'], ['Meena Kumari', 'Housekeeping'], ['Prakash Singh', 'Engineer']],
    complaints: [['Loud music after midnight', 'Complaint', 'Noise', 'Room 301', 'Done', 2, 26], ['AC not cooling', 'Repair', 'AC and heating', 'Room 304', 'Assigned', 0, 1, true], ['Extra pillows', 'Request', 'Housekeeping', 'Room 202', 'New', null, 0.3], ['Key card stopped working', 'Repair', 'Door and key', 'Room 102', 'New', null, 0.2, true]] },
  { type: 'apt', name: 'Lakeview Residency', city: 'Pune', admin: 'Sanjay Bhat', months: 11, feesPaid: [11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0], part: 1000, rooms: 'A-101:2:1 A-102:1:0 A-103:3:1 B-101:2:1 B-102:2:0 B-103:3:1 A-201:2:1 A-202:1:1 A-203:3:0 B-201:2:1 B-202:2:1 B-203:3:0 A-301:2:0 A-302:3:1 B-301:1:1 B-302:2:1', expenses: [42000, 26500, 18000, 15200, 12000, 14500],
    staff: [['Mahesh Gowda', 'Plumber'], ['Salim Khan', 'Electrician'], ['LiftCare team', 'Lift contractor']],
    complaints: [['Someone parked in my slot', 'Complaint', 'Parking', 'Car park', 'New', null, 3], ['Lift stops between floors', 'Repair', 'Lift', 'Lift A', 'In progress', 2, 4, true], ['Low water pressure', 'Repair', 'Water supply', 'Flat A-302', 'New', null, 1]] },
  { type: 'pg', name: 'Sai Krupa Ladies PG', city: 'Hyderabad', admin: 'Padma Reddy', months: 2, feesPaid: [2], rooms: '101:2:2 102:3:2 103:2:1 201:2:2 202:3:3 203:1:0', expenses: [16000, 14500, 6200, 2100, 1200, 2800], staff: [], complaints: [] },
  { type: 'hotel', name: 'Palm Grove Inn', city: 'Goa', admin: 'Savio Dsouza', months: 3, feesPaid: [3, 2, 1, 0], rooms: '101:2:1 102:2:0 103:1:1 201:2:1 202:3:1 203:2:0', expenses: [62000, 28000, 24000, 17000, 14000, 9000], staff: [], complaints: [] },
  { type: 'apt', name: 'Silver Heights', city: 'Chennai', admin: 'Murali Krishnan', months: 11, blocked: true, feesPaid: [11, 10, 9, 8, 7, 6, 5, 4, 3, 2], rooms: 'A-101:2:1 A-102:2:1 A-201:3:0 A-202:1:1', expenses: [14000, 7000, 5000, 3500, 4000, 3000], staff: [], complaints: [] },
];

export async function seed(password = 'demo1234') {
  const hash = await bcrypt.hash(password, 10);
  const now = today();
  const month = thisMonth();
  const writes = [];
  const save = (ref, data) => writes.push([ref, data]);

  const person = (role, name, phone, email, more = {}) => {
    const id = newId();
    save(users.doc(String(id)), newUser({ role, name, phone, email, password_hash: hash, ...more }));
    save(loginRef('phone', phone), { user_id: id });
    if (email) save(loginRef('email', email), { user_id: id });
    return id;
  };
  person('super', 'Super admin', '1234500000', 'super@example.com');

  for (const [n, p] of PROPERTIES.entries()) {
    const num = n + 1;
    const id = newId();
    const first = addMonths(month, -p.months);
    const contact = { admin: p.admin, phone: `123450000${num}`, email: `${dot(p.admin)}@example.com` };
    const adminId = person('admin', contact.admin, contact.phone, contact.email, { property_id: id });
    const property = { id, ...propertyData({ type: p.type, name: p.name, city: p.city, ...contact, adminId, fee: APP_FEE[p.type], joinedOn: `${first}-01` }) };
    if (p.blocked) Object.assign(property, { active: false, blocked_for: 'unpaid', remind_at: null, pauses: [{ from_month: addMonths(month, 1), to_month: null }] });
    property.staff = p.staff.map(([name, role], i) => ({ id: newId(), name, role, phone: `12345${num}8${String(i + 1).padStart(3, '0')}` }));

    for (const ago of p.feesPaid) {
      const m = addMonths(month, -ago);
      const paidOn = `${m}-0${3 + ((num + ago) % 6)}`;
      save(appMonthRef(id, m), { property_id: id, month: m, payments: [{ amount: !ago && p.part ? p.part : APP_FEE[p.type], mode: (num + ago) % 3 ? 'UPI' : 'Bank transfer', paid_on: paidOn > now ? now : paidOn }] });
    }

    const months = {};
    const totals = (day) => (months[day.slice(0, 7)] ??= { received: 0, expenses: 0, categories: {} });
    const addStay = (stay, userId, pays) => {
      const stayId = newId();
      const paid = pays.reduce((sum, x) => sum + x.amount, 0);
      const owed = stay.charges.reduce((sum, c) => sum + c.amount, 0) - paid;
      save(inside(property, 'stays').doc(String(stayId)), { ...stay, user_id: userId, remind: true, paid, listed: !stay.ended_on || owed > 0 });
      for (const x of pays) { save(inside(property, 'payments').doc(String(newId())), { stay_id: stayId, ...x }); totals(x.paid_on).received += x.amount; }
      return stayId;
    };

    const guests = p.type === 'hotel' ? Array.from({ length: 12 }, (_, i) => { const g = { name: PEOPLE[(i + 5) % PEOPLE.length], phone: `12345${num}9${String(i).padStart(3, '0')}`, email: null }; return { ...g, id: person('user', g.name, g.phone, null, { active: false, password_hash: null, property_id: id, property_ids: [id] }) }; }) : [];
    const floors = {};
    const rooms = [];
    const eaters = [];
    let k = 0;
    for (const [r, spec] of p.rooms.split(' ').entries()) {
      const [number, kind, full] = spec.split(':');
      const f = Number(number.replace(/\D/g, '')[0]);
      floors[f] ??= { id: newId(), name: FLOORS[f], sort: f };
      const type = property.room_types[kind - 1];
      const room = { id: newId(), number, price: type.price, floor_id: floors[f].id, room_type_id: type.id, units: [] };
      rooms.push(room);
      for (const [i, label] of (p.type === 'pg' ? [...'ABC'].slice(0, type.capacity) : ['']).entries()) {
        const unit = { id: newId(), label, stay_id: null };
        room.units.push(unit);
        const place = { unit_id: unit.id, room_id: room.id, number, label, price: type.price };
        if (p.type === 'hotel') for (const { guest, stay, pays } of pastGuests(place, r, guests, `${first < addMonths(month, -5) ? addMonths(month, -5) : first}-01`, now)) addStay(stay, guest.id, pays);
        if (i >= Number(full)) continue;
        const name = PEOPLE[k % PEOPLE.length];
        const who = { name, phone: `12345${num}${String(k + 1).padStart(4, '0')}`, email: `${dot(name)}${num}${k + 1}@example.com` };
        const { stay, pays } = currentStay(property, place, who, k, first);
        const openStays = []; // filled in once the stay has its id
        const userId = person('user', who.name, who.phone, who.email, { property_id: id, property_ids: [id], open_stays: openStays });
        eaters.push(userId);
        unit.stay_id = addStay(stay, userId, pays);
        openStays.push(unit.stay_id);
        k += 1;
      }
    }
    property.floors = Object.values(floors);
    save(layoutRef(property), { rooms });

    for (const [i, m] of lastMonths(6).filter((x) => x >= first).entries()) for (const [j, v] of p.expenses.entries()) {
      const spentOn = `${m}-${String([1, 4, 7, 9, 12, 16][j]).padStart(2, '0')}`;
      if (spentOn > now) continue;
      const category = CATALOG[p.type].expenseCategories[j];
      const amount = Math.round((v * (1 + (((i * 7 + j * 5) % 9) - 4) / 40)) / 50) * 50;
      save(inside(property, 'expenses').doc(String(newId())), { spent_on: spentOn, category, amount, note: '', mode: j % 3 ? 'UPI' : 'Bank transfer' });
      totals(spentOn).expenses += amount;
      totals(spentOn).categories[category] = amount;
    }
    for (const [m, t] of Object.entries(months)) save(monthRef(property, m), t);

    for (const [i, [description, kind, category, place, status, who, hours, urgent]] of p.complaints.entries()) {
      const at = new Date(Date.now() - hours * 3600e3).toISOString();
      const staff = who === null ? null : property.staff[who];
      const steps = ['Raised', ...(staff ? [`Assigned to ${staff.name}`] : []), ...(['In progress', 'Done'].includes(status) ? ['Work started'] : []), ...(status === 'Done' ? ['Marked as done'] : [])];
      save(inside(property, 'complaints').doc(String(newId())), { number: 101 + i, user_id: null, raised_by: PEOPLE[i + 1], phone: null, via_link: false, kind, category, place, description, photo: null, urgent: !!urgent, status, open: status !== 'Done', staff_id: staff?.id ?? null, staff: staff?.name ?? null, created_at: at, events: steps.map((text) => ({ text, at })) });
    }
    property.last_complaint = 100 + p.complaints.length;
    property.open_complaints = p.complaints.filter((c) => c[4] !== 'Done').length;
    if (p.type === 'pg') for (const [d, date] of [now, addDays(now, 1)].entries()) {
      const choices = Object.fromEntries(eaters.filter((_, i) => (i + d) % 4).map((userId, i) => [userId, { morning: (i + d) % 5 > 0, afternoon: (i + d) % 3 > 0, night: (i + d) % 6 > 0 }]));
      save(foodDays.doc(`${property.id}_${date}`), { property_id: property.id, date, choices, menu: { morning: { served: true, text: ['Idli and sambar', 'Poha'][d] }, afternoon: { served: true, text: ['Rice, dal and sabzi', 'Lemon rice'][d] }, night: { served: true, text: ['Chapati and paneer', 'Chapati and dal'][d] } } });
    }
    const { id: propertyId, ...data } = property;
    save(properties.doc(String(propertyId)), data);
  }

  for (let i = 0; i < writes.length; i += 400) {
    const batch = db.batch();
    for (const [ref, data] of writes.slice(i, i + 400)) batch.set(ref, data);
    await batch.commit();
  }
}

function currentStay(property, place, who, k, first) {
  const now = today();
  const month = thisMonth();
  const hotel = property.type === 'hotel';
  const share = [1, 0, 1, 0.5, 1][k % 5]; // how much of the latest bill is paid
  const start = addMonths(month, -(4 + (k % 5)));
  const from = hotel ? addDays(now, -(k % 3) - 1) : `${start < first ? first : start}-0${1 + (k % 5)}`;
  const stay = { ...place, ...who, from_date: from, checkout_date: hotel ? addDays(now, (k % 4) + 1) : null, ended_on: null, deposit: hotel ? 0 : place.price, charges: [] };
  stay.charges = missingCharges(property, stay);
  if (!hotel && k % 9 === 2) Object.assign(stay, { leave_on: addDays(now, 12 + k), notice_on: addDays(now, -5) });
  const pays = stay.charges.map((b, i) => {
    const on = hotel ? from : addDays(b.due_date, (k % 4) - 1);
    return { amount: i === stay.charges.length - 1 ? b.amount * share : b.amount, mode: k % 2 ? 'Cash' : 'UPI', paid_on: on > now ? now : on < from ? from : on };
  }).filter((x) => x.amount);
  return { stay, pays };
}

// Earlier hotel guests, so the monthly charts have something to show.
function pastGuests(place, r, guests, start, now) {
  const out = [];
  for (let from = addDays(start, r % 6), i = r; from < addDays(now, -8); from = addDays(from, 6 + ((i + r) % 3)), i += 1) {
    const guest = guests[i % guests.length];
    const checkout = addDays(from, 2 + (i % 2));
    const amount = place.price * nights(from, checkout);
    out.push({
      guest,
      stay: { ...place, name: guest.name, phone: guest.phone, email: null, from_date: from, checkout_date: checkout, ended_on: checkout, deposit: 0, charges: [{ period: 'stay', amount, due_date: checkout }] },
      pays: [{ amount, mode: i % 2 ? 'Card' : 'UPI', paid_on: checkout }],
    });
  }
  return out;
}
