import { config } from './config.js';
import { checkConnection, db } from './db.js';
import { app } from './app.js';
import { startScheduler } from './services/scheduler.js';
import { setUpSuperAdmin } from './services/super-admin.js';

try { await checkConnection(); } catch (e) { console.error(`Cannot use Firestore. ${e.message}`); process.exit(1); }
try {
  const result = await setUpSuperAdmin();
  if (result && result !== 'unchanged') console.log(`Super admin ${config.superAdmin.email} ${result} from .env.`);
} catch (e) { console.error(`Cannot set up the super admin. ${e.message}`); process.exit(1); }
const stop = startScheduler();
const server = app.listen(config.port, (error) => {
  if (error) { console.error(error.message); process.exit(1); }
  console.log(`SpicySpace API is running on http://localhost:${config.port}/api`);
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { stop(); server.close(async () => { await db.terminate(); process.exit(0); }); server.closeIdleConnections(); });
