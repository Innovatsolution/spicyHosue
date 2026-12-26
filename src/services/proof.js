// The photo of a resident's government ID, kept as base64 in Firestore under their stay:
//   properties/{property}/stays/{stay}/files/proof
// It has its own document so the room map does not load every photo, and because one document holds at most 1 MB.
import { db, get, inside } from '../db.js';
import { bad, missing } from '../errors.js';
import { photoKind } from '../uploads.js';

const MAX_BYTES = 700 * 1024; // about 950 KB as base64
const stayRef = (p, stayId) => inside(p, 'stays').doc(String(stayId));
const proofRef = (p, stayId) => stayRef(p, stayId).collection('files').doc('proof');

async function change(p, stayId, data) {
  await db.runTransaction(async (t) => {
    if (!(await get(stayRef(p, stayId), t))) throw missing('This stay was not found.');
    if (data) t.set(proofRef(p, stayId), data); else t.delete(proofRef(p, stayId));
    t.update(stayRef(p, stayId), { has_proof: !!data });
  });
}
export async function saveProof(p, stayId, file) {
  if (!file) throw bad('Add a photo of the government proof.');
  const kind = photoKind(file.buffer);
  if (!kind) throw bad('Add a JPG, PNG or WebP photo.');
  if (file.buffer.length > MAX_BYTES) throw bad('The photo is too large. Use a photo smaller than 700 KB.');
  await change(p, stayId, { image: `data:image/${kind === 'jpg' ? 'jpeg' : kind};base64,${file.buffer.toString('base64')}`, added_at: new Date().toISOString() });
}
export const removeProof = (p, stayId) => change(p, stayId, null);
export async function readProof(p, stayId) {
  const saved = (await proofRef(p, stayId).get()).data();
  if (!saved) throw missing('There is no photo.');
  return { image: saved.image, addedAt: saved.added_at };
}
