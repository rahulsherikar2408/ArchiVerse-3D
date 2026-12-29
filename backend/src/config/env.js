import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const initialProd = (process.env.NODE_ENV || 'development') === 'production';
dotenv.config({ path: path.resolve(__dirname, '../../../.env'), override: !initialProd });
dotenv.config({ path: path.resolve(__dirname, '../../.env'), override: !initialProd });

const nodeEnv = process.env.NODE_ENV || 'development';
const isProd = nodeEnv === 'production';

const clerkSecret = (process.env.CLERK_SECRET_KEY || '').trim();
const isClerkConfigured = Boolean(clerkSecret && !clerkSecret.includes('your_clerk'));

const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || '').trim();
const cloudKey = (process.env.CLOUDINARY_API_KEY || '').trim();
const cloudSecret = (process.env.CLOUDINARY_API_SECRET || '').trim();
const isCloudinaryConfigured = Boolean(
  cloudName &&
    cloudKey &&
    cloudSecret &&
    !cloudName.includes('your_cloud') &&
    !cloudKey.includes('your_cloudinary') &&
    !cloudSecret.includes('your_cloudinary')
);

const redisUrl = (process.env.REDIS_URL || 'redis://127.0.0.1:6379').trim();
const corsOrigins = (process.env.CORS_ORIGINS || 'http://localhost:5173,http://127.0.0.1:5173')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

export const env = {
  nodeEnv,
  isProd,
  port: Number(process.env.PORT || 5000),
  mongodbUri: (process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/archiverse3d').trim(),
  frontendUrl: (process.env.FRONTEND_URL || 'http://localhost:5173').trim(),
  corsOrigins,
  clerkSecretKey: isClerkConfigured ? clerkSecret : '',
  clerkPublishableKey: (process.env.CLERK_PUBLISHABLE_KEY || '').trim(),
  isClerkConfigured,
  devAuthAllowed: !isProd && !isClerkConfigured && String(process.env.ALLOW_DEV_AUTH || 'true').toLowerCase() === 'true',
  cloudinary: {
    cloudName,
    apiKey: cloudKey,
    apiSecret: cloudSecret,
    folderRoot: (process.env.CLOUDINARY_FOLDER_ROOT || 'archiverse').trim(),
    useSignedUrls: String(process.env.CLOUDINARY_USE_SIGNED_URLS || 'true').toLowerCase() === 'true',
  },
  isCloudinaryConfigured,
  redisUrl,
  allowInMemoryQueue: !isProd && String(process.env.ALLOW_IN_MEMORY_QUEUE || 'true').toLowerCase() === 'true',
  aiEngineUrl: (process.env.AI_ENGINE_URL || 'http://127.0.0.1:8000').replace(/\/+$/, ''),
  aiEngineTimeoutMs: Number(process.env.AI_ENGINE_TIMEOUT_MS || 120000),
  aiEngineInternalToken: (process.env.AI_ENGINE_INTERNAL_TOKEN || '').trim(),
  maxUploadSizeMb: Math.max(1, Number(process.env.MAX_UPLOAD_SIZE_MB || 20)),
  uploadsRoot: path.resolve(__dirname, '../../uploads'),
};
