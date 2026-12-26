// The page that opens from a property's public link, without signing in: complaints, food for a PG,
// and the leaving date for a PG or apartment.
// A mobile number finds only someone staying at that property now, and shows their first name and room.
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { get, layoutRef, properties, publicLinkRef } from '../db.js';
import { CATALOG, roomName } from '../catalog.js';
import { ApiError, bad, missing } from '../errors.js';
import { check, phone, text, z } from '../validate.js';
import { addComplaint, complaintRule } from '../services/complaints.js';
import { chooseMeal, choiceRule, foodFor } from '../services/food.js';
import { noticeRule } from '../services/notice.js';
import { giveNotice, residentHome, residentsByPhone } from '../services/residents.js';
import { onePhoto } from '../uploads.js';

export const publicForm = Router();
const message = { error: 'Too many requests were sent. Please try again later.' };
const limiter = (options) => rateLimit({ windowMs: 15 * 60e3, standardHeaders: true, legacyHeaders: false, skip: () => process.env.NODE_ENV === 'test', message, ...options });
// People in one building often share one internet address, so the general limit is wide.
const general = limiter({ limit: 600 });
// Numbers that are not found are counted separately, so nobody can try many numbers to see who stays here.
const wrongNumbers = limiter({ limit: 15, skipSuccessfulRequests: true });
const complaints = limiter({ limit: 30 });
const perLink = limiter({ windowMs: 60 * 60e3, limit: 100, standardHeaders: false, keyGenerator: (req) => req.params.token });

async function openLink(req, _res, next) {
  const { token } = req.params;
  const link = /^[\w-]{22}$/.test(token) ? (await publicLinkRef(token).get()).data() : null;
  const property = link && (await get(properties.doc(String(link.property_id))));
  if (!property || property.public_token !== token) throw missing('This link no longer works. Ask the office for the new one.');
  if (!property.active) throw new ApiError(403, 'This form is not available right now. Please contact the office.');
  req.property = property;
  next();
}
const allPlaces = async (p) => {
  const numbers = ((await layoutRef(p).get()).data()?.rooms ?? []).map((r) => r.number).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  return [...numbers.map((n) => roomName(p.type, n)), ...CATALOG[p.type].sharedPlaces];
};
const personRule = z.object({ phone, person: z.coerce.number().int().positive().optional() });
async function peopleFor(req) {
  const { phone: number, person } = check(personRule, req.body);
  const people = await residentsByPhone(req.property, number);
  return { number, people: person ? people.filter((u) => u.id === person) : people };
}
async function knownPerson(req) {
  const { people } = await peopleFor(req);
  if (!people.length) throw new ApiError(404, 'This mobile number is not registered here. Check the number or ask the office.', 'UNKNOWN_NUMBER');
  if (people.length > 1) throw bad('Choose your name first.');
  return people[0];
}

publicForm.get('/complaints/:token', general, openLink, async (req, res) => {
  res.json({ property: { name: req.property.name, type: req.property.type }, places: await allPlaces(req.property), categories: CATALOG[req.property.type].complaintCategories });
});

// The number is sent in the body, so it never ends up in an address or a server log.
publicForm.post('/complaints/:token/person', general, wrongNumbers, openLink, async (req, res) => {
  const { people } = await peopleFor(req);
  if (!people.length) throw new ApiError(404, 'This mobile number is not registered here. Check the number or ask the office.', 'UNKNOWN_NUMBER');
  res.json({ people: await Promise.all(people.map(async (u) => {
    const [home, food] = await Promise.all([residentHome(req.property, u), foodFor(req.property, u.id)]);
    return { id: u.id, name: u.name.split(' ')[0], ...home, food };
  })) });
});

publicForm.put('/complaints/:token/food', general, wrongNumbers, openLink, async (req, res) => {
  const choice = check(choiceRule, req.body);
  const person = await knownPerson(req);
  await chooseMeal(req.property, person.id, choice);
  res.json({ food: await foodFor(req.property, person.id) });
});

publicForm.put('/complaints/:token/notice', general, wrongNumbers, openLink, async (req, res) => {
  const b = check(noticeRule, req.body);
  res.json({ notice: await giveNotice(req.property, await knownPerson(req), b) });
});

// Someone who is not registered, such as a family member, can still send a complaint with their name.
publicForm.post('/complaints/:token', general, complaints, perLink, openLink, onePhoto, async (req, res) => {
  const p = req.property;
  const { number, people } = await peopleFor(req);
  if (people.length > 1) throw bad('Choose your name first.');
  const [person] = people;
  const { places, categories } = person ? await residentHome(p, person) : { places: await allPlaces(p), categories: CATALOG[p.type].complaintCategories };
  const name = person?.name ?? check(z.object({ name: text('name', 80) }), req.body).name;
  const b = check(complaintRule(places, categories), req.body);
  res.status(201).json({ number: await addComplaint(p, b, req.file, { user_id: person?.id ?? null, name, phone: number, via_link: true }) });
});
