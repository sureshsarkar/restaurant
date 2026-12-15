import { storeImage } from '../services/upload.service.js';
import { audit } from '../services/audit.service.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const uploadImage = asyncHandler(async (req, res) => {
  if (!req.file) throw ApiError.badRequest('No image received (field name: file)');
  if (!req.user.restaurant) throw ApiError.badRequest('No restaurant is associated with this account');
  const img = await storeImage(req.file.buffer, { restaurantId: req.user.restaurant, folder: req.query.folder });
  audit(req, 'upload.image', { entity: 'Image', entityId: img.publicId });
  res.status(201).json({ success: true, data: img });
});
