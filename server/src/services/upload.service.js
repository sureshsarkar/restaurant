import fs from 'node:fs/promises';
import path from 'node:path';
import { v2 as cloudinary } from 'cloudinary';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { randomToken } from '../utils/crypto.js';

export const UPLOAD_DIR = path.resolve(import.meta.dirname, '../../uploads');
export const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

/** Detects the real type from magic bytes - never trust the client's mimetype/extension. */
export function sniffImage(buf) {
  if (buf.length > 12 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length > 12 && buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return 'webp';
  return null;
}

export const cloudinaryEnabled = () => Boolean(env.CLOUDINARY_URL);

export async function storeImage(buffer, { restaurantId, folder = 'misc' }) {
  const ext = sniffImage(buffer);
  if (!ext) throw ApiError.badRequest('Only JPEG, PNG or WebP images are allowed');
  const safeFolder = folder.replace(/[^a-z0-9_-]/gi, '').slice(0, 30) || 'misc';

  if (cloudinaryEnabled()) {
    cloudinary.config({ secure: true });
    const result = await new Promise((resolve, reject) => {
      cloudinary.uploader
        .upload_stream({ folder: `rms/${restaurantId}/${safeFolder}`, resource_type: 'image' }, (err, r) => (err ? reject(err) : resolve(r)))
        .end(buffer);
    });
    return { url: result.secure_url, publicId: result.public_id };
  }

  if (env.isProd) throw new ApiError(503, 'Image storage is not configured (set CLOUDINARY_URL)', 'STORAGE_UNAVAILABLE');
  // Development fallback: local disk, served from /uploads.
  const dir = path.join(UPLOAD_DIR, String(restaurantId), safeFolder);
  await fs.mkdir(dir, { recursive: true });
  const name = `${randomToken(12)}.${ext}`;
  await fs.writeFile(path.join(dir, name), buffer);
  return { url: `/uploads/${restaurantId}/${safeFolder}/${name}`, publicId: `local:${restaurantId}/${safeFolder}/${name}` };
}

/** Loads an image we stored (for embedding in PDFs). Returns null on any problem. PDFKit supports PNG/JPEG only. */
export async function loadStoredImage(url) {
  try {
    if (url.startsWith('/uploads/')) {
      const file = path.resolve(UPLOAD_DIR, url.slice('/uploads/'.length));
      if (!file.startsWith(UPLOAD_DIR + path.sep)) return null; // path traversal guard
      const buf = await fs.readFile(file);
      return ['png', 'jpg'].includes(sniffImage(buf)) ? buf : null;
    }
    if (/^https:\/\/res\.cloudinary\.com\//.test(url)) {
      const png = url.replace('/upload/', '/upload/f_png,w_400/');
      const r = await fetch(png, { signal: AbortSignal.timeout(4000) });
      if (!r.ok) return null;
      const buf = Buffer.from(await r.arrayBuffer());
      return buf.length < 2 * 1024 * 1024 && sniffImage(buf) === 'png' ? buf : null;
    }
  } catch { /* fall through */ }
  return null;
}
