import { Project } from '../models/Project.js';
import { ProcessingJob } from '../models/ProcessingJob.js';
import { Reconstruction } from '../models/Reconstruction.js';
import { GeneratedModel } from '../models/GeneratedModel.js';
import { getAccessibleAssetUrl, readAssetBuffer } from '../config/cloudinary.js';
import { ApiError } from '../middleware/auth.js';
import { assertObjectId } from '../utils/validation.js';
import { enqueueReconstructionJob, getQueueMode } from '../queues/reconstructionQueue.js';
import { getLatestProjectEvent, publishProjectEvent, subscribeProjectEvents } from '../services/eventBus.js';

export async function startReconstruction(req, res, next) {
  try {
    const projectId = assertObjectId(req.params.projectId, 'project ID');
    const project = await Project.findOne({ _id: projectId, userId: req.authUser._id });
    if (!project) {
      throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Project not found or access denied.');
    }
    if (!project.blueprint) {
      throw new ApiError(400, 'BLUEPRINT_REQUIRED', 'Upload a blueprint before starting 3D reconstruction.');
    }

    // Prevent duplicate concurrent runs
    const existingActive = await ProcessingJob.findOne({
      projectId: project._id,
      jobStatus: { $in: ['queued', 'active'] },
    });
    if (existingActive) {
      throw new ApiError(409, 'JOB_ALREADY_RUNNING', 'Reconstruction is already queued or running for this project.');
    }

    const job = await ProcessingJob.create({
      projectId: project._id,
      userId: req.authUser._id,
      jobStatus: 'queued',
      currentStage: 'uploading_blueprint',
      progress: 2,
      processingLogs: [
        {
          stage: 'queued',
          message: `Job queued via ${getQueueMode()}.`,
          level: 'info',
          timestamp: new Date(),
        },
      ],
    });

    project.status = 'queued';
    project.latestJob = job._id;
    await project.save();

    const enqueueInfo = await enqueueReconstructionJob({
      projectId: project._id,
      dbJobId: job._id,
      userId: req.authUser._id,
    });

    publishProjectEvent(project._id, {
      jobId: String(job._id),
      jobStatus: 'queued',
      currentStage: 'uploading_blueprint',
      stageLabel: 'Queued for reconstruction',
      progress: 2,
      log: job.processingLogs[0],
    });

    res.status(202).json({
      success: true,
      data: {
        job,
        queueMode: enqueueInfo.queuedWith,
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function retryReconstruction(req, res, next) {
  return startReconstruction(req, res, next);
}

export async function getReconstructionStatus(req, res, next) {
  try {
    const projectId = assertObjectId(req.params.projectId, 'project ID');
    const project = await Project.findOne({ _id: projectId, userId: req.authUser._id }).lean();
    if (!project) {
      throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Project not found or access denied.');
    }
    const job = await ProcessingJob.findOne({ projectId: project._id }).sort({ createdAt: -1 }).lean();
    res.json({
      success: true,
      data: {
        projectStatus: project.status,
        job: job || null,
        queueMode: getQueueMode(),
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function getReconstructionResult(req, res, next) {
  try {
    const projectId = assertObjectId(req.params.projectId, 'project ID');
    const project = await Project.findOne({ _id: projectId, userId: req.authUser._id }).lean();
    if (!project) {
      throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Project not found or access denied.');
    }
    const reconstruction = await Reconstruction.findOne({ projectId: project._id }).sort({ version: -1 }).lean();
    if (!reconstruction) {
      throw new ApiError(404, 'RECONSTRUCTION_NOT_FOUND', 'No reconstruction result exists for this project yet.');
    }
    if (reconstruction.previewPublicId && reconstruction.previewStorageProvider === 'cloudinary') {
      reconstruction.previewUrl = getAccessibleAssetUrl({
        publicId: reconstruction.previewPublicId,
        resourceType: 'image',
        storageProvider: 'cloudinary',
        fallbackUrl: reconstruction.previewUrl,
      });
    }
    res.json({ success: true, data: reconstruction });
  } catch (err) {
    next(err);
  }
}

export async function streamReconstructionEvents(req, res, next) {
  try {
    const projectId = assertObjectId(req.params.projectId, 'project ID');
    const project = await Project.findOne({ _id: projectId, userId: req.authUser._id }).lean();
    if (!project) {
      throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Project not found or access denied.');
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const sendEvent = (eventName, payload) => {
      res.write(`event: ${eventName}\n`);
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    // Send initial authoritative snapshot from MongoDB
    const job = await ProcessingJob.findOne({ projectId: project._id }).sort({ createdAt: -1 }).lean();
    const cached = getLatestProjectEvent(projectId);
    sendEvent('snapshot', {
      projectId: String(projectId),
      projectStatus: project.status,
      job: job || null,
      latestEvent: cached,
    });

    const unsubscribe = subscribeProjectEvents(projectId, (evt) => {
      sendEvent('progress', evt);
    });

    const keepAlive = setInterval(() => {
      res.write(`: heartbeat ${Date.now()}\n\n`);
    }, 15000);

    req.on('close', () => {
      clearInterval(keepAlive);
      unsubscribe();
      res.end();
    });
  } catch (err) {
    next(err);
  }
}

export async function getGeneratedModel(req, res, next) {
  try {
    const projectId = assertObjectId(req.params.projectId, 'project ID');
    const project = await Project.findOne({ _id: projectId, userId: req.authUser._id }).lean();
    if (!project) {
      throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Project not found or access denied.');
    }
    const model = await GeneratedModel.findOne({ projectId: project._id }).sort({ createdAt: -1 }).lean();
    if (!model) {
      throw new ApiError(404, 'MODEL_NOT_FOUND', 'Generated 3D model not found for this project.');
    }
    const accessibleUrl = getAccessibleAssetUrl({
      publicId: model.cloudinaryPublicId,
      resourceType: 'raw',
      storageProvider: model.storageProvider,
      fallbackUrl: model.secureUrl,
    });
    res.json({
      success: true,
      data: {
        ...model,
        secureUrl: accessibleUrl,
        proxyUrl: `/api/models/${projectId}/file`,
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function getGeneratedModelMetadata(req, res, next) {
  try {
    const projectId = assertObjectId(req.params.projectId, 'project ID');
    const project = await Project.findOne({ _id: projectId, userId: req.authUser._id }).lean();
    if (!project) {
      throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Project not found or access denied.');
    }
    const model = await GeneratedModel.findOne({ projectId: project._id }).sort({ createdAt: -1 }).lean();
    if (!model) {
      throw new ApiError(404, 'MODEL_NOT_FOUND', 'No model metadata found.');
    }
    res.json({
      success: true,
      data: {
        format: model.format,
        fileSize: model.fileSize,
        storageProvider: model.storageProvider,
        modelMetadata: model.modelMetadata,
        createdAt: model.createdAt,
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function downloadGeneratedModelFile(req, res, next) {
  try {
    const projectId = assertObjectId(req.params.projectId, 'project ID');
    const project = await Project.findOne({ _id: projectId, userId: req.authUser._id }).lean();
    if (!project) {
      throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Project not found or access denied.');
    }
    const model = await GeneratedModel.findOne({ projectId: project._id }).sort({ createdAt: -1 }).lean();
    if (!model) {
      throw new ApiError(404, 'MODEL_NOT_FOUND', 'Generated 3D model not found.');
    }
    const buffer = await readAssetBuffer({
      publicId: model.cloudinaryPublicId,
      secureUrl: model.secureUrl,
      storageProvider: model.storageProvider,
      resourceType: 'raw',
      fileFormat: 'glb',
    });
    res.setHeader('Content-Type', 'model/gltf-binary');
    res.setHeader('Content-Length', String(buffer.length));
    res.setHeader('Content-Disposition', `inline; filename="${project.projectName.replace(/[^a-zA-Z0-9_-]/g, '_')}.glb"`);
    res.send(buffer);
  } catch (err) {
    next(err);
  }
}

export async function getWalkthroughPayload(req, res, next) {
  try {
    const projectId = assertObjectId(req.params.projectId, 'project ID');
    const project = await Project.findOne({ _id: projectId, userId: req.authUser._id }).lean();
    if (!project) {
      throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Project not found or access denied.');
    }
    const [reconstruction, model] = await Promise.all([
      Reconstruction.findOne({ projectId: project._id }).sort({ version: -1 }).lean(),
      GeneratedModel.findOne({ projectId: project._id }).sort({ createdAt: -1 }).lean(),
    ]);
    if (!reconstruction) {
      throw new ApiError(404, 'WALKTHROUGH_NOT_READY', 'Reconstruction has not completed yet for this project.');
    }
    res.json({
      success: true,
      data: {
        project: {
          _id: project._id,
          projectName: project.projectName,
          description: project.description,
          status: project.status,
          stats: project.stats,
          storageProvider: project.storageProvider,
        },
        reconstruction: {
          version: reconstruction.version,
          structuralJSON: reconstruction.structuralJSON,
          measuredDimensions: reconstruction.measuredDimensions,
          estimatedDimensions: reconstruction.estimatedDimensions,
          validationWarnings: reconstruction.validationWarnings,
          reconstructionMetadata: reconstruction.reconstructionMetadata,
        },
        model: model
          ? {
              format: model.format,
              fileSize: model.fileSize,
              storageProvider: model.storageProvider,
              secureUrl: getAccessibleAssetUrl({
                publicId: model.cloudinaryPublicId,
                resourceType: 'raw',
                storageProvider: model.storageProvider,
                fallbackUrl: model.secureUrl,
              }),
              proxyUrl: `/api/models/${projectId}/file`,
              modelMetadata: model.modelMetadata,
            }
          : null,
      },
    });
  } catch (err) {
    next(err);
  }
}
