// The complaint form, used by residents who are signed in and by the public link.
import { db, get, increment, inside, newId, propertyRef } from '../db.js';
import { text, z } from '../validate.js';
import { removePhoto, savePhoto } from '../uploads.js';

export const complaintRule = (places, categories) => z.object({
  kind: z.enum(['Repair', 'Complaint', 'Request'], 'Choose what this is.'),
  category: z.enum(categories, 'Choose what it is about.'),
  place: z.enum(places, 'Choose the place.'),
  description: text('description', 1000),
  urgent: z.enum(['true', 'false']).optional().default('false'),
});

// from: who sent it, { user_id, name, phone, via_link }
export async function addComplaint(property, form, file, from) {
  const photo = await savePhoto(file);
  try {
    const number = await db.runTransaction(async (t) => {
      const next = ((await get(propertyRef(property), t)).last_complaint ?? 100) + 1;
      const at = new Date().toISOString();
      t.update(propertyRef(property), { last_complaint: next, open_complaints: increment(1) });
      t.create(inside(property, 'complaints').doc(String(newId())), {
        number: next, user_id: from.user_id, raised_by: from.name, phone: from.phone, via_link: from.via_link, kind: form.kind, category: form.category, place: form.place, description: form.description, urgent: form.urgent === 'true', photo,
        status: 'New', open: true, staff_id: null, staff: null, created_at: at, events: [{ text: from.via_link ? 'Sent through the public link' : 'Raised', at }],
      });
      return next;
    });
    return `C-${number}`;
  } catch (e) { await removePhoto(photo); throw e; }
}
