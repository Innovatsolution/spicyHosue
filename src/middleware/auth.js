import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { get, properties, users } from '../db.js';
import { ApiError } from '../errors.js';

export const makeToken = (user) => jwt.sign({ id: user.id, v: user.token_version }, config.jwtSecret, { expiresIn: '30d', algorithm: 'HS256' });

const blocked = (role) => new ApiError(403, role === 'admin' ? 'This account is blocked. Contact the super admin.' : 'This app is not available for your property right now. Contact your admin.', 'BLOCKED');

// The property an account belongs to. A resident belongs to one only while staying there.
export const homeOf = async (user) => (user.property_id && (user.role === 'admin' || user.open_stays.length) ? get(properties.doc(String(user.property_id))) : null);

// The same, but stops if there is none or it is blocked.
export async function propertyOf(user) {
  if (user.role === 'super') return null;
  const property = await homeOf(user);
  if (!property) throw new ApiError(403, 'This login is not linked to a property. Contact your admin.');
  if (!property.active) throw blocked(user.role);
  return property;
}

export async function signedIn(req, _res, next) {
  const token = (req.get('authorization') || '').replace(/^Bearer /, '');
  let data;
  try { data = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] }); } catch { throw new ApiError(401, 'Please sign in again.'); }
  const user = await get(users.doc(String(data.id)));
  if (!user || !user.active || user.token_version !== data.v) throw new ApiError(401, 'Please sign in again.');
  req.user = user;
  next();
}

export const only = (...roles) => (req, _res, next) => { if (!roles.includes(req.user.role)) throw new ApiError(403, 'You cannot open this.'); next(); };

// Admins always work on their own property. The super admin says which one with X-Property-Id.
export async function withProperty(req, _res, next) {
  if (req.user.role === 'super') {
    const id = Number(req.get('x-property-id'));
    req.property = Number.isSafeInteger(id) && id > 0 ? await get(properties.doc(String(id))) : null;
    if (!req.property) throw new ApiError(404, 'Property not found.');
  } else req.property = await propertyOf(req.user);
  next();
}
