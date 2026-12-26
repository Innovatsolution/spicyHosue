// Fills an empty Firestore database with the sample properties from the prototype.
import { config } from '../src/config.js';
import { checkConnection, db, properties, users } from '../src/db.js';
import { seed } from '../src/sample-data.js';

if (config.production) { console.error('Sample data is for development only.'); process.exit(1); }
try {
  await checkConnection();
  const [people, places] = await Promise.all([users.limit(1).get(), properties.limit(1).get()]);
  if (!people.empty || !places.empty) console.log('The database already has data, so nothing was added.');
  else {
    console.log(`Adding sample data to the Firebase project ${config.firebase.projectId}. This takes a minute.`);
    await seed();
    console.log(`Sample data added. All sample email logins use the password demo1234.\n  ${config.superAdmin.email ? 'Super admin  use SUPER_ADMIN_EMAIL and SUPER_ADMIN_PASSWORD from .env' : 'Super admin  12345 00000  super@example.com'}\n  PG admin     12345 00001  joseph.mathew@example.com\n  Hotel admin  12345 00002  prakash.singh@example.com\n  Flat admin   12345 00003  sanjay.bhat@example.com\n  PG resident  12345 10004\nOTPs are printed in the terminal where the server runs.`);
  }
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally { await db.terminate(); }
