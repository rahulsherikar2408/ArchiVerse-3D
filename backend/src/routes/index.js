import { Router } from 'express';
import path from 'node:path';
import fs from 'node:fs/promises';
import { env } from '../config/env.js';
import { requireAuth } from '../middleware/auth.js';
import { blueprintUpload } from '../middleware/upload.js';
import { uploadLimiter } from '../middleware/rateLimiter.js';
import { isDatabaseConnected } from '../config/db.js';
import { checkAiEngineHealth } from '../services/aiEngineClient.js';
import { getQueueMode } from '../queues/reconstructionQueue.js';
import {
  createProject,
  deleteProject,
  getCurrentUser,
  getProjectById,
  listProjects,
  updateProject,
} from '../controllers/projectController.js';
import {
  deleteBlueprintById,
  getBlueprintByProject,
  uploadBlueprint,
} from '../controllers/blueprintController.js';
import {
  downloadGeneratedModelFile,
  getGeneratedModel,
  getGeneratedModelMetadata,
  getReconstructionResult,
  getReconstructionStatus,
  getWalkthroughPayload,
  retryReconstruction,
  startReconstruction,
  streamReconstructionEvents,
} from '../controllers/reconstructionController.js';

const router = Router();

// Public health & capability status
router.get('/health', async (_req, res) => {
  const ai = await checkAiEngineHealth();
  res.json({
    status: 'ok',
    service: 'archiverse-backend',
    version: '1.0.0',
    databaseConnected: isDatabaseConnected(),
    queueMode: getQueueMode(),
    clerkConfigured: env.isClerkConfigured,
    devAuthAllowed: env.devAuthAllowed,
    cloudinaryConfigured: env.isCloudinaryConfigured,
    storageMode: env.isCloudinaryConfigured ? 'cloudinary' : 'local-dev',
    aiEngine: ai,
  });
});

// Local development asset delivery (only active when not using Cloudinary)
router.get('/assets/:category/:filename', async (req, res, next) => {
  try {
    if (env.isProd) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Not available in production.' } });
    }
    const allowedCats = new Set(['blueprints', 'generated-models', 'previews', 'textures', 'furniture']);
    const { category, filename } = req.params;
    if (!allowedCats.has(category) || filename.includes('..') || filename.includes('/') || filename.includes('\\')) {
      return res.status(400).json({ success: false, error: { code: 'INVALID_ASSET_PATH', message: 'Invalid asset path.' } });
    }
    const full = path.resolve(env.uploadsRoot, category, filename);
    if (!full.startsWith(env.uploadsRoot)) {
      return res.status(403).end();
    }
    const data = await fs.readFile(full);
    const ext = path.extname(filename).toLowerCase();
    const mime =
      ext === '.glb' ? 'model/gltf-binary' :
      ext === '.pdf' ? 'application/pdf' :
      ext === '.png' ? 'image/png' :
      ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' :
      'application/octet-stream';
    res.setHeader('Content-Type', mime);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(data);
  } catch (err) {
    if (err.code === 'ENOENT') {
      return res.status(404).json({ success: false, error: { code: 'ASSET_NOT_FOUND', message: 'Asset not found.' } });
    }
    next(err);
  }
});

// Protected routes (Clerk JWT or explicit non-production dev mode)
router.get('/users/me', requireAuth, getCurrentUser);

router.post('/projects', requireAuth, createProject);
router.get('/projects', requireAuth, listProjects);
router.get('/projects/:id', requireAuth, getProjectById);
router.patch('/projects/:id', requireAuth, updateProject);
router.delete('/projects/:id', requireAuth, deleteProject);

router.post('/blueprints/upload', requireAuth, uploadLimiter, blueprintUpload.single('blueprint'), uploadBlueprint);
router.get('/blueprints/:projectId', requireAuth, getBlueprintByProject);
router.delete('/blueprints/:id', requireAuth, deleteBlueprintById);

router.post('/reconstruction/:projectId/start', requireAuth, startReconstruction);
router.post('/reconstruction/:projectId/retry', requireAuth, retryReconstruction);
router.get('/reconstruction/:projectId/status', requireAuth, getReconstructionStatus);
router.get('/reconstruction/:projectId/result', requireAuth, getReconstructionResult);
router.get('/reconstruction/:projectId/events', requireAuth, streamReconstructionEvents);

router.get('/models/:projectId', requireAuth, getGeneratedModel);
router.get('/models/:projectId/metadata', requireAuth, getGeneratedModelMetadata);
router.get('/models/:projectId/file', requireAuth, downloadGeneratedModelFile);

router.get('/walkthrough/:projectId', requireAuth, getWalkthroughPayload);

export default router;
