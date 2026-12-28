import { v2 as cloudinary } from 'cloudinary';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { env } from './env.js';

if (env.isCloudinaryConfigured) {
  cloudinary.config({
    cloud_name: env.cloudinary.cloudName,
    api_key: env.cloudinary.apiKey,
    api_secret: env.cloudinary.apiSecret,
    secure: true,
  });
}

export const CLOUDINARY_FOLDERS = {
  blueprints: `${env.cloudinary.folderRoot}/blueprints`,
  generatedModels: `${env.cloudinary.folderRoot}/generated-models`,
  previews: `${env.cloudinary.folderRoot}/previews`,
  textures: `${env.cloudinary.folderRoot}/textures`,
  furniture: `${env.cloudinary.folderRoot}/furniture`,
};

function buildSignedUrl({ publicId, resourceType, format = '', expiresInSec = 60 * 60 * 6 }) {
  const resType = resourceType || 'image';
  // Cloudinary's CDN denies authenticated raw PDF/GLB delivery on strict accounts (401 ACL).
  // Use the official signed download API endpoint for raw assets.
  if (resType === 'raw') {
    return cloudinary.utils.private_download_url(publicId, '', {
      resource_type: 'raw',
      type: 'authenticated',
      expires_at: Math.floor(Date.now() / 1000) + expiresInSec,
    });
  }
  return cloudinary.url(publicId, {
    resource_type: resType,
    type: 'authenticated',
    sign_url: true,
    secure: true,
    ...(format ? { format } : {}),
  });
}
function sanitizeBaseName(name) {
  return (name || 'asset')
    .replace(/\.[^/.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'asset';
}

function getLocalSubdir(folderKey) {
  switch (folderKey) {
    case 'blueprints':
      return 'blueprints';
    case 'generatedModels':
      return 'generated-models';
    case 'previews':
      return 'previews';
    case 'textures':
      return 'textures';
    case 'furniture':
      return 'furniture';
    default:
      return 'blueprints';
  }
}

/**
 * Upload a Buffer to Cloudinary (raw for PDF/GLB, image for JPG/PNG/previews).
 * In non-production dev environments without Cloudinary credentials, explicitly stores to local disk
 * and marks storageProvider: "local-dev".
 */
export async function uploadAssetBuffer({ buffer, originalFileName, folderKey, resourceType, mimeType }) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new Error('Cannot upload empty asset buffer.');
  }

  const ext = path.extname(originalFileName || '').toLowerCase() || (resourceType === 'raw' ? '.bin' : '.png');
  const uniqueSuffix = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
  const cleanName = sanitizeBaseName(originalFileName);
  const folder = CLOUDINARY_FOLDERS[folderKey] || CLOUDINARY_FOLDERS.blueprints;

  if (env.isCloudinaryConfigured) {
    const publicId =
      resourceType === 'raw' ? `${cleanName}-${uniqueSuffix}${ext}` : `${cleanName}-${uniqueSuffix}`;

    const result = await new Promise((resolve, reject) => {
      const uploadStream = cloudinary.uploader.upload_stream(
        {
          folder,
          public_id: publicId,
          resource_type: resourceType,
          type: env.cloudinary.useSignedUrls ? 'authenticated' : 'upload',
          overwrite: false,
          unique_filename: true,
        },
        (err, res) => {
          if (err) reject(err);
          else resolve(res);
        }
      );
      uploadStream.end(buffer);
    });

    const deliveredUrl = env.cloudinary.useSignedUrls
      ? buildSignedUrl({
          publicId: result.public_id,
          resourceType,
          format: result.format || ext.replace('.', ''),
          expiresInSec: 60 * 60 * 24,
        })
      : result.secure_url;

    return {
      publicId: result.public_id,
      secureUrl: deliveredUrl,
      rawSecureUrl: result.secure_url,
      resourceType,
      storageProvider: 'cloudinary',
      format: result.format || ext.replace('.', ''),
      fileSize: result.bytes || buffer.length,
    };
  }

  if (env.isProd) {
    throw new Error('Cloudinary credentials are required in production (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET).');
  }

  // Explicit local development storage fallback
  const subdir = getLocalSubdir(folderKey);
  const dir = path.join(env.uploadsRoot, subdir);
  await fs.mkdir(dir, { recursive: true });
  const storedName = `${cleanName}-${uniqueSuffix}${ext}`;
  const fullPath = path.join(dir, storedName);
  await fs.writeFile(fullPath, buffer);

  const publicId = `local/${subdir}/${storedName}`;
  const secureUrl = `/api/assets/${subdir}/${storedName}`;

  return {
    publicId,
    secureUrl,
    rawSecureUrl: secureUrl,
    resourceType,
    storageProvider: 'local-dev',
    format: ext.replace('.', ''),
    fileSize: buffer.length,
    mimeType: mimeType || 'application/octet-stream',
  };
}

export function getAccessibleAssetUrl({ publicId, resourceType, storageProvider, fallbackUrl, format = '' }) {
  if (storageProvider === 'cloudinary' && env.isCloudinaryConfigured && publicId) {
    if (env.cloudinary.useSignedUrls) {
      return buildSignedUrl({ publicId, resourceType, format });
    }
  }
  return fallbackUrl;
}

export async function readAssetBuffer({ publicId, secureUrl, storageProvider, resourceType, fileFormat }) {
  if (storageProvider === 'local-dev' && publicId?.startsWith('local/')) {
    const rel = publicId.replace(/^local\//, '');
    const full = path.resolve(env.uploadsRoot, rel);
    if (!full.startsWith(env.uploadsRoot)) {
      throw new Error('Invalid local asset path.');
    }
    return fs.readFile(full);
  }
  const inferredType =
    resourceType || (publicId?.endsWith('.pdf') || publicId?.endsWith('.glb') ? 'raw' : 'image');

  let url = secureUrl;
  if (storageProvider === 'cloudinary' && env.isCloudinaryConfigured && publicId) {
    if (env.cloudinary.useSignedUrls) {
      // Use Cloudinary's signed private download API for reliable backend reads
      url = cloudinary.utils.private_download_url(
        publicId,
        inferredType === 'raw' ? '' : (fileFormat || ''),
        {
          resource_type: inferredType,
          type: 'authenticated',
          expires_at: Math.floor(Date.now() / 1000) + 600,
        }
      );
    } else {
      url = secureUrl;
    }
  }

  const res = await fetch(url);
  if (!res.ok) {
    const cldErr = res.headers.get('x-cld-error');
    throw new Error(`Failed to fetch asset from storage (HTTP ${res.status}${cldErr ? `: ${cldErr}` : ''}).`);
  }
  const arr = await res.arrayBuffer();
  return Buffer.from(arr);
}

export async function deleteAsset({ publicId, resourceType, storageProvider }) {
  if (!publicId) return;
  if (storageProvider === 'local-dev' || publicId.startsWith('local/')) {
    const rel = publicId.replace(/^local\//, '');
    const full = path.resolve(env.uploadsRoot, rel);
    if (full.startsWith(env.uploadsRoot)) {
      await fs.unlink(full).catch(() => {});
    }
    return;
  }
  if (env.isCloudinaryConfigured) {
    await cloudinary.uploader.destroy(publicId, {
      resource_type: resourceType || 'image',
      type: env.cloudinary.useSignedUrls ? 'authenticated' : 'upload',
      invalidate: true,
    });
  }
}
