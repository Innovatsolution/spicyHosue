import { newId } from '../db.js';
import { CATALOG, DEFAULT_MESSAGE } from '../catalog.js';
import { monthOf, today } from '../dates.js';
import { remindAt } from './reminders.js';

// What a new account starts with. The sample data uses it too.
export function propertyData({ type, name, city, adminId, admin, phone: adminPhone, email, fee, joinedOn = today() }) {
  const settings = { enabled: true, due_day: 5, offsets: 'before,on,after', time: '10:00', channel: 'WhatsApp', message: DEFAULT_MESSAGE, last_run: '' };
  return {
    type, name, city, admin_id: adminId, admin, phone: adminPhone, email, active: true, joined_on: joinedOn,
    fees: [{ from_month: monthOf(joinedOn), amount: fee }], pauses: [], floors: [], staff: [],
    room_types: CATALOG[type].roomTypes.map(([typeName, capacity, price]) => ({ id: newId(), name: typeName, capacity, price })),
    settings, remind_at: remindAt(settings, true), last_complaint: 100, open_complaints: 0,
  };
}
