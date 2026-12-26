// Runs every minute while the server is on.
import { today } from '../dates.js';
import { blockUnpaid } from './blocking.js';
import { deleteOldFood } from './food.js';
import { runReminders } from './reminders.js';

export function startScheduler() {
  let busy = false;
  let checkedOn = '';
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      if (checkedOn !== today()) {
        const old = await deleteOldFood();
        if (old) console.log(`Deleted ${old} old food records`);
        const blocked = await blockUnpaid();
        checkedOn = today();
        if (blocked.length) console.log(`Blocked for an unpaid app fee: ${blocked.join(', ')}`);
      }
      const sent = await runReminders();
      if (sent) console.log(`Sent ${sent} payment reminders`);
    } catch (e) { console.error(`The scheduler failed, trying again in a minute: ${e.message}`); } finally { busy = false; }
  };
  tick();
  const timer = setInterval(tick, 60e3);
  timer.unref();
  return () => clearInterval(timer);
}
