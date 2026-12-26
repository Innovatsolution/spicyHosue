import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import multer from 'multer';
import { config } from './config.js';
import { bad } from './errors.js';

const root = path.resolve(config.uploadDir);
export const onePhoto = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: 1, fields: 12 } }).single('photo');

// Looks at the file itself, because its name and type can be faked.
export function photoKind(b) {
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}
export async function savePhoto(file) {
  if (!file) return null;
  const ext = photoKind(file.buffer);
  if (!ext) throw bad('Add a JPG, PNG or WebP photo.');
  const name = `${crypto.randomUUID()}.${ext}`;
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(path.join(root, name), file.buffer);
  return name;
}
export const removePhoto = (name) => name && fs.rm(path.join(root, path.basename(name)), { force: true });
export const photoOptions = { root, headers: { 'cache-control': 'private, max-age=3600' } };
