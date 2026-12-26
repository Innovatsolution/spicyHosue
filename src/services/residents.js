// Someone staying at a property now, with their room and what they may choose in the complaint form.
import { db, inside, rows } from '../db.js';
import { missing } from '../errors.js';
import { CATALOG, placeName, roomName } from '../catalog.js';
import { noticeFor, setLeaving } from './notice.js';
import { findUser } from './users.js';

export async function residentHome(property, user) {
  const stays = rows({ docs: await db.getAll(...user.open_stays.map((id) => inside(property, 'stays').doc(String(id)))) });
  const { complaintCategories, sharedPlaces } = CATALOG[property.type];
  const rooms = [...new Set(stays.map((s) => roomName(property.type, s.number)))];
  return { home: placeName(property.type, stays[0].number, stays[0].label), places: [...rooms, ...sharedPlaces], categories: complaintCategories, notice: noticeFor(property, stays) };
}

// A resident may give notice only for their own place.
export async function giveNotice(property, user, { stayId, leaveOn }) {
  if (!user.open_stays.includes(stayId)) throw missing('This place is not yours.');
  await setLeaving(property, stayId, leaveOn);
  return (await residentHome(property, user)).notice;
}

// Finds a resident by mobile number, but only if they are staying at this property now.
export async function residentByPhone(property, phone) {
  const user = await findUser('phone', phone);
  return user?.role === 'user' && user.active && user.property_id === property.id && user.open_stays.length ? user : null;
}
