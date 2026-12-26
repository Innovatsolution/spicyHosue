// Which meals PG residents will eat. Only today and tomorrow are kept: older days are deleted every night.
// One document per property and day: { menu: { morning: { served, text } }, choices: { userId: { morning: true } } }
import { db, foodDays, propertyRef } from '../db.js';
import { addDays, clock, today } from '../dates.js';
import { placeName } from '../catalog.js';
import { ApiError, bad } from '../errors.js';
import { z } from '../validate.js';
import { openStays } from './money.js';

export const MEALS = ['morning', 'afternoon', 'night'];
const CLOSES = { morning: '07:00', afternoon: '11:00', night: '18:00' }; // the admin can change these

const days = () => [today(), addDays(today(), 1)];
const dayRef = (p, date) => foodDays.doc(`${p.id}_${date}`);
const loadDays = async (p) => (await db.getAll(...days().map((d) => dayRef(p, d)))).map((snap, i) => ({ date: days()[i], menu: {}, choices: {}, ...snap.data() }));
const closesOf = (p) => ({ ...CLOSES, ...p.food_closes });
const isOpen = (p, date, meal) => date > today() || (date === today() && clock() < closesOf(p)[meal]);
const mealInfo = (p, day, meal) => ({ id: meal, served: day.menu[meal]?.served ?? true, menu: day.menu[meal]?.text ?? '', closesAt: closesOf(p)[meal], open: isOpen(p, day.date, meal) });

const day = z.string().refine((d) => days().includes(d), 'Food can be chosen only for today and tomorrow. Open the page again.');
export const choiceRule = z.object({ date: day, meal: z.enum(MEALS, 'Choose the meal.'), eat: z.boolean('Choose yes or no.') });
export const setupRule = z.object({
  date: day,
  menu: z.object(Object.fromEntries(MEALS.map((m) => [m, z.object({ served: z.boolean(), text: z.string().trim().max(120, 'The menu is too long.') })]))),
  closes: z.object(Object.fromEntries(MEALS.map((m) => [m, z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Choose the time.')]))),
});

// What one resident sees.
export async function foodFor(p, userId) {
  if (p.type !== 'pg') return null;
  return (await loadDays(p)).map((d) => ({ date: d.date, meals: MEALS.map((m) => ({ ...mealInfo(p, d, m), eat: d.choices[userId]?.[m] ?? null })) }));
}

export async function chooseMeal(p, userId, { date, meal, eat }) {
  if (p.type !== 'pg') throw new ApiError(404, 'Food is only for PGs and hostels.');
  if (!isOpen(p, date, meal)) throw bad('The time to choose this meal is over. Please tell the office.');
  const saved = (await dayRef(p, date).get()).data();
  if (saved?.menu?.[meal]?.served === false) throw bad('This meal is not served on this day.');
  await dayRef(p, date).set({ property_id: p.id, date, choices: { [userId]: { [meal]: eat } } }, { merge: true });
}

// What the admin sees: everyone staying now, with their room and answers.
export async function foodBoard(p) {
  const [saved, stays] = await Promise.all([loadDays(p), openStays(p)]);
  const people = new Map();
  for (const s of stays.filter((x) => !x.ended_on)) {
    const place = placeName(p.type, s.number, s.label);
    if (people.has(s.user_id)) people.get(s.user_id).place += ` and ${place}`;
    else people.set(s.user_id, { id: s.user_id, name: s.name, phone: s.phone, place });
  }
  const list = [...people.values()].sort((a, b) => a.place.localeCompare(b.place, 'en', { numeric: true }));
  return {
    days: saved.map((d) => ({
      date: d.date,
      meals: MEALS.map((m) => {
        const answers = list.map((x) => d.choices[x.id]?.[m]);
        return { ...mealInfo(p, d, m), yes: answers.filter((a) => a === true).length, no: answers.filter((a) => a === false).length, waiting: answers.filter((a) => a === undefined).length };
      }),
      people: list.map((x) => ({ ...x, eat: Object.fromEntries(MEALS.map((m) => [m, d.choices[x.id]?.[m] ?? null])) })),
    })),
  };
}

export async function setUpFood(p, { date, menu, closes }) {
  const batch = db.batch();
  batch.set(dayRef(p, date), { property_id: p.id, date, menu }, { merge: true });
  batch.update(propertyRef(p), { food_closes: closes });
  await batch.commit();
}

export async function deleteOldFood(before = today()) {
  let deleted = 0;
  for (;;) {
    const old = await foodDays.where('date', '<', before).limit(300).get();
    if (old.empty) return deleted;
    const batch = db.batch();
    old.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    deleted += old.size;
  }
}
