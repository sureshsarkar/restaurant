import { z } from 'zod';
import { objectId } from './common.js';

export const imageRef = z.object({
  url: z.string().max(500).refine((u) => /^(https:\/\/res\.cloudinary\.com\/|\/uploads\/)/.test(u), 'Image must come from the upload endpoint'),
  publicId: z.string().max(300).optional(),
});
export const paise = z.number().int().min(0).max(100_000_000);
export const optionalBranchQuery = z.object({ branch: objectId.optional() }).passthrough();
