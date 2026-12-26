// The date a resident plans to leave, for PGs and apartments. It is only information for the admin:
// the bed or flat stays theirs until the admin marks it vacant.
import { db, get, inside } from '../db.js';
import { placeName } from '../catalog.js';
import { addDays, isDay, today } from '../dates.js';
import { ApiError, bad, missing } from '../errors.js';
import { id, z } from '../validate.js';

const NOTICE_DAYS = 30; // each admin can change it
export const noticeDays = (p) => p.notice_days ?? NOTICE_DAYS;
export const daysRule = z.object({ days: z.coerce.number('Enter the number of days.').int('Enter whole days.').min(0, 'Enter 0 or more days.').max(180, 'Up to 180 days are allowed.') });

const leaveOn = z.union([z.null(), z.string().refine(isDay, 'Choose the leaving date.')], 'Choose the leaving date.'); // null takes it back
export const leaveRule = z.object({ leaveOn });
export const noticeRule = z.object({ stayId: id, leaveOn });

export const noticeFor = (p, stays) => (p.type === 'hotel' ? null : { days: noticeDays(p), stays: stays.map((s) => ({ id: s.id, place: placeName(p.type, s.number, s.label), leaveOn: s.leave_on ?? null, givenOn: s.notice_on ?? null })) });

export async function setLeaving(p, stayId, date) {
  if (p.type === 'hotel') throw new ApiError(404, 'Leaving dates are only for PGs and apartments.');
  if (date && date < today()) throw bad('The leaving date cannot be in the past.');
  if (date && date > addDays(today(), 365)) throw bad('Choose a leaving date within one year.');
  const ref = inside(p, 'stays').doc(String(stayId));
  await db.runTransaction(async (t) => {
    const stay = await get(ref, t);
    if (!stay) throw missing('This stay was not found.');
    if (stay.ended_on) throw bad('This place is already vacant.');
    if ((stay.leave_on ?? null) !== date) t.update(ref, { leave_on: date, notice_on: date && today() });
  });
}
