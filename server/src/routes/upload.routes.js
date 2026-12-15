import { Router } from 'express';
import multer from 'multer';
import { PERMISSIONS as P } from '@rms/shared';
import { authenticate, authorizeAny } from '../middleware/auth.js';
import { uploadImage } from '../controllers/upload.controller.js';
import { MAX_IMAGE_BYTES } from '../services/upload.service.js';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_IMAGE_BYTES, files: 1 } });
const r = Router();
r.post('/image', authenticate, authorizeAny(P.MENU_MANAGE, P.SETTINGS_MANAGE, P.TABLES_MANAGE), upload.single('file'), uploadImage);
export default r;
