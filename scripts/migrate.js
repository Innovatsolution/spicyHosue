import { db, migrate } from '../src/db.js';

const [, files] = await migrate();
console.log(files.length ? `Updated the database: ${files.join(', ')}` : 'The database is up to date.');
await db.destroy();
