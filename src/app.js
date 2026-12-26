import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import multer from 'multer';
import { config } from './config.js';
import { properties } from './db.js';
import { ApiError } from './errors.js';
import { only, signedIn, withProperty } from './middleware/auth.js';
import { auth } from './routes/auth.js';
import { superAdmin } from './routes/super.js';
import { admin } from './routes/admin.js';
import { user } from './routes/user.js';
import { publicForm } from './routes/public.js';

const APP_ADDRESSES = ['capacitor://localhost', 'https://localhost', 'http://localhost'];

export const app = express();
app.set('trust proxy', config.trustProxy);
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors({ origin: [...APP_ADDRESSES, ...config.corsOrigins], allowedHeaders: ['content-type', 'authorization', 'x-property-id'], maxAge: 3600 }));
app.use(express.json({ limit: '100kb' }));
app.use('/api', rateLimit({ windowMs: 60e3, limit: 300, standardHeaders: true, legacyHeaders: false, skip: () => process.env.NODE_ENV === 'test', message: { error: 'Too many requests. Wait a minute.' } }));

app.get('/api/health', async (_req, res) => { await properties.limit(1).get(); res.json({ ok: true }); });
app.use('/api/auth', auth);
app.use('/api/public', publicForm);
app.use('/api/super', signedIn, only('super'), superAdmin);
app.use('/api/admin', signedIn, only('admin', 'super'), withProperty, admin);
app.use('/api/user', signedIn, only('user'), user);

app.use((_req, _res, next) => next(new ApiError(404, 'Not found.')));
app.use((e, _req, res, next) => {
  if (res.headersSent) return next(e);
  if (e instanceof multer.MulterError) return res.status(400).json({ error: e.code === 'LIMIT_FILE_SIZE' ? 'The photo must be smaller than 8 MB.' : 'The photo could not be read.' });
  if (e instanceof ApiError) return res.status(e.status).json({ error: e.message, code: e.code });
  if (e.status >= 400 && e.status < 500) return res.status(e.status).json({ error: 'The request could not be read.' });
  // Firestore gave up after several tries because others were changing the same thing.
  if (e.code === 10) return res.status(409).json({ error: 'Someone else changed this at the same moment. Please try again.' });
  console.error(e);
  if (e.code === 8) return res.status(503).json({ error: 'The database has reached its daily limit. Try again later.' });
  return res.status(500).json({ error: 'Something went wrong. Please try again.' });
});
