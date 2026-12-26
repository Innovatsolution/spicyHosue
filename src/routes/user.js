import { Router } from 'express';
import { db, get, increment, inside, newId, propertyRef, rows } from '../db.js';
import { CATALOG, placeName, roomName } from '../catalog.js';
import { check, text, z } from '../validate.js';
import { propertyOf } from '../middleware/auth.js';
import { onePhoto, removePhoto, savePhoto } from '../uploads.js';

export const user = Router();

async function mine(req) {
  const property = await propertyOf(req.user);
  const stays = rows({ docs: await db.getAll(...req.user.open_stays.map((id) => inside(property, 'stays').doc(String(id)))) });
  const { complaintCategories, sharedPlaces } = CATALOG[property.type];
  const rooms = [...new Set(stays.map((s) => roomName(property.type, s.number)))];
  return { property, home: placeName(property.type, stays[0].number, stays[0].label), places: [...rooms, ...sharedPlaces], categories: complaintCategories };
}

user.get('/home', async (req, res) => {
  const { property, home, places, categories } = await mine(req);
  res.json({ name: req.user.name, home, places, categories, property: { name: property.name, type: property.type } });
});

user.post('/complaints', onePhoto, async (req, res) => {
  const { property, places, categories } = await mine(req);
  const b = check(z.object({
    kind: z.enum(['Repair', 'Complaint', 'Request'], 'Choose what this is.'),
    category: z.enum(categories, 'Choose what it is about.'),
    place: z.enum(places, 'Choose the place.'),
    description: text('description', 1000),
    urgent: z.enum(['true', 'false']).optional().default('false'),
  }), req.body);
  const photo = await savePhoto(req.file);
  try {
    const number = await db.runTransaction(async (t) => {
      const next = ((await get(propertyRef(property), t)).last_complaint ?? 100) + 1;
      const at = new Date().toISOString();
      t.update(propertyRef(property), { last_complaint: next, open_complaints: increment(1) });
      t.create(inside(property, 'complaints').doc(String(newId())), {
        number: next, user_id: req.user.id, raised_by: req.user.name, kind: b.kind, category: b.category, place: b.place, description: b.description, urgent: b.urgent === 'true', photo,
        status: 'New', open: true, staff_id: null, staff: null, created_at: at, events: [{ text: 'Raised', at }],
      });
      return next;
    });
    res.status(201).json({ number: `C-${number}` });
  } catch (e) { await removePhoto(photo); throw e; }
});
