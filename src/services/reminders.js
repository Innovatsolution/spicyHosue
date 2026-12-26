// Works out who to remind and sends the reminders at the time each property chose.
import { db, get, inside, newId, properties } from '../db.js';
import { addDays, clock, daysBetween, shortDay, today } from '../dates.js';
import { placeName, rupees } from '../catalog.js';
import { moneyOf, nextMonthDue, openStays } from './money.js';
import { sendMessage } from './messaging.js';

// Which bill, if any, calls for a reminder on this day.
export function billToRemind(settings, type, stay, money, day) {
  const on = (o) => settings.offsets.split(',').includes(o);
  const hotel = type === 'hotel';
  const early = hotel ? 1 : 3;
  const bills = money.unpaid.map((b) => ({ dueDate: b.dueDate, amount: money.balance }));
  if (!hotel) bills.push({ dueDate: nextMonthDue(settings.due_day), amount: money.balance + stay.price });
  const exact = bills.find((b) => { const n = daysBetween(b.dueDate, day); return (on('before') && n === -early) || (on('on') && n === 0); });
  if (exact) return exact;
  const oldest = money.unpaid[0];
  const late = oldest ? daysBetween(oldest.dueDate, day) : 0;
  return on('after') && late > 0 && late % (hotel ? 1 : 7) === 0 ? bills[0] : null;
}

export function nextReminder(settings, type, stay, money) {
  if (!settings.enabled || !stay.remind) return 'Paused';
  if (type === 'hotel' && !money.balance) return 'Not needed';
  const start = clock() < settings.time && settings.last_run !== today() ? 0 : 1;
  for (let i = start; i < 70; i += 1) {
    const day = addDays(today(), i);
    if (billToRemind(settings, type, stay, money, day)) return `${shortDay(day)}, ${settings.time}`;
  }
  return 'None set';
}

export const fillMessage = (template, v) => template.replaceAll('{name}', v.name).replaceAll('{amount}', v.amount).replaceAll('{room}', v.room).replaceAll('{date}', v.date);

// When to send next. Saved on the property, so each check reads only the properties whose time has come.
export function remindAt(settings, active, day = today(), time = clock()) {
  if (!settings.enabled || !active) return null;
  return `${settings.time > time && settings.last_run !== day ? day : addDays(day, 1)}T${settings.time}`;
}

export async function remindStay(property, stay, bill, onceKey = null) {
  const { settings } = property;
  const message = fillMessage(settings.message, { name: stay.name, amount: rupees(bill.amount), room: placeName(property.type, stay.number, stay.label), date: shortDay(bill.dueDate) });
  const ref = inside(property, 'reminders').doc(String(onceKey ?? newId()));
  try {
    await ref.create({ stay_id: stay.id, channel: settings.channel, message, status: 'sent', created_at: new Date().toISOString() });
  } catch (e) { if (e.code === 6) return false; throw e; } // already sent today
  try {
    await sendMessage({ channel: settings.channel, phone: stay.phone, message, kind: 'payment-reminder' });
  } catch (e) {
    await ref.update({ status: 'failed' });
    throw e;
  }
  return true;
}

export async function runReminders(day = today(), time = clock()) {
  const now = `${day}T${time}`;
  const waiting = await properties.where('remind_at', '<=', now).get();
  let sent = 0;
  for (const { ref } of waiting.docs) {
    // Claim the day first, so two servers never send the same reminders.
    const property = await db.runTransaction(async (t) => {
      const p = await get(ref, t);
      if (!p?.remind_at || p.remind_at > now) return null;
      // The server was off yesterday; wait for today's time.
      if (p.settings.time > time) { t.update(ref, { remind_at: `${day}T${p.settings.time}` }); return null; }
      t.update(ref, { remind_at: `${addDays(day, 1)}T${p.settings.time}`, 'settings.last_run': day });
      return p;
    });
    if (!property) continue;
    for (const stay of await openStays(property)) {
      if (stay.ended_on || !stay.remind) continue;
      const bill = billToRemind(property.settings, property.type, stay, moneyOf(stay), day);
      if (!bill) continue;
      try { if (await remindStay(property, stay, bill, `${stay.id}_${day}`)) sent += 1; } catch (e) { console.error(`Reminder to stay ${stay.id} failed: ${e.message}`); }
    }
  }
  return sent;
}

export function startReminders() {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try { const n = await runReminders(); if (n) console.log(`Sent ${n} payment reminders`); } catch (e) { console.error(`Reminders could not run, trying again in a minute: ${e.message}`); } finally { busy = false; }
  };
  tick();
  const timer = setInterval(tick, 60e3);
  timer.unref();
  return () => clearInterval(timer);
}
