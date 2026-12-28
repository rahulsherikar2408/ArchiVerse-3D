import multer from 'multer';
import path from 'node:path';
import { env } from '../config/env.js';
import { ApiError } from './auth.js';

const ALLOWED_EXTS = new Set(['.pdf', '.jpg', '.jpeg', '.png']);
const ALLOWED_MIMES = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/jpg']);

function matchesMagicBytes(buffer, ext) {
  if (!buffer || buffer.length < 8) return false;
  if (ext === '.pdf') {
    return buffer[0] === 0x25 && buffer[1] === 0x50 && buffer[2] === 0x44 && buffer[3] === 0x46; // %PDF
  }
  if (ext === '.png') {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    );
  }
  if (ext === '.jpg' || ext === '.jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  return false;
}

const storage = multer.memoryStorage();

export const blueprintUpload = multer({
  storage,
  limits: {
    fileSize: env.maxUploadSizeMb * 1024 * 1024,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = (file.mimetype || '').toLowerCase();
    if (!ALLOWED_EXTS.has(ext) || !ALLOWED_MIMES.has(mime)) {
      return cb(new ApiError(400, 'INVALID_FILE_TYPE', 'Unsupported file format. Only PDF, JPG, JPEG, and PNG blueprints are allowed.'));
    }
    cb(null, true);
  },
});

export function validateUploadedBlueprintFile(file) {
  if (!file) {
    throw new ApiError(400, 'FILE_REQUIRED', 'Please attach a blueprint file (PDF, JPG, JPEG, or PNG).');
  }
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (!ALLOWED_EXTS.has(ext)) {
    throw new ApiError(400, 'INVALID_FILE_TYPE', 'Unsupported file extension.');
  }
  if (!matchesMagicBytes(file.buffer, ext)) {
    throw new ApiError(400, 'INVALID_FILE_CONTENT', 'Uploaded file signature does not match its declared blueprint format.');
  }
  return ext.replace('.', '');
}
