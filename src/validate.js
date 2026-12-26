import { z } from 'zod';
import { bad } from './errors.js';
import { isDay, isMonth, thisMonth } from './dates.js';
import { PAYMENT_MODES } from './catalog.js';

export const cleanPhone = (v) => { const n = String(v ?? '').replace(/\D/g, ''); return n.length === 12 && n.startsWith('91') ? n.slice(2) : n; };

export const text = (label, max) => z.string({ error: `Enter the ${label}.` }).trim().min(1, `Enter the ${label}.`).max(max, `The ${label} is too long.`);
export const phone = z.any().transform(cleanPhone).refine((v) => /^\d{10}$/.test(v), 'Enter a 10-digit mobile number.');
export const optionalEmail = z.string().trim().toLowerCase().max(160).refine((v) => v === '' || z.email().safeParse(v).success, 'Enter a valid email.').optional().default('').transform((v) => v || null);
export const password = z.string().min(8, 'Use at least 8 characters for the password.').max(72, 'The password is too long.');
export const rupee = (label) => z.coerce.number({ error: `Enter the ${label} as a number.` }).int(`Enter the ${label} in whole rupees.`).min(1, `Enter the ${label}.`).max(100000000, `The ${label} is too large.`);
export const rupeeOrZero = (label) => z.coerce.number({ error: `Enter the ${label} as a number.` }).int(`Enter the ${label} in whole rupees.`).min(0, `The ${label} cannot be negative.`).max(100000000, `The ${label} is too large.`).optional().default(0);
export const day = (label) => z.string({ error: `Choose the ${label}.` }).refine(isDay, `Choose the ${label}.`);
export const month = z.string().refine(isMonth, 'Choose a month.');
export const mode = z.enum(PAYMENT_MODES, 'Choose how it was paid.');
export const id = z.coerce.number().int().positive();

export function check(schema, data) {
  const r = schema.safeParse(data ?? {});
  if (!r.success) throw bad(r.error.issues[0].message);
  return r.data;
}
export const monthFrom = (req) => (req.query.month ? check(month, req.query.month) : thisMonth());
export const idFrom = (req, name = 'id') => check(id, req.params[name]);
export { z };
