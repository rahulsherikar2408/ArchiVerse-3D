import { User } from '../models/User.js';
import { Project } from '../models/Project.js';
import { Blueprint } from '../models/Blueprint.js';
import { ProcessingJob } from '../models/ProcessingJob.js';
import { Reconstruction } from '../models/Reconstruction.js';
import { GeneratedModel } from '../models/GeneratedModel.js';
import { deleteAsset, getAccessibleAssetUrl } from '../config/cloudinary.js';
import { ApiError } from '../middleware/auth.js';
import { assertObjectId, createProjectSchema, updateProjectSchema } from '../utils/validation.js';
import { env } from '../config/env.js';
import { removeReconstructionJob } from '../queues/reconstructionQueue.js';
import { clearProjectEvent } from '../services/eventBus.js';

export async function getCurrentUser(req, res) {
  const user = await User.findById(req.authUser._id).lean();
  res.json({
    success: true,
    data: {
      user,
      authMode: req.authMode,
      config: {
        clerkConfigured: env.isClerkConfigured,
        cloudinaryConfigured: env.isCloudinaryConfigured,
        devAuthAllowed: env.devAuthAllowed,
      },
    },
  });
}

export async function createProject(req, res, next) {
  try {
    const parsed = createProjectSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ApiError(400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid project data.', parsed.error.issues);
    }
    const project = await Project.create({
      userId: req.authUser._id,
      projectName: parsed.data.projectName,
      description: parsed.data.description,
      referenceWidthMeters: parsed.data.referenceWidthMeters ?? null,
      status: 'draft',
    });
    res.status(201).json({ success: true, data: project });
  } catch (err) {
    next(err);
  }
}

export async function listProjects(req, res, next) {
  try {
    const { search = '', status = 'all', sort = 'newest' } = req.query;
    const filter = { userId: req.authUser._id };

    if (status && status !== 'all') {
      filter.status = String(status);
    }
    if (search && String(search).trim()) {
      const escaped = String(search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [
        { projectName: { $regex: escaped, $options: 'i' } },
        { description: { $regex: escaped, $options: 'i' } },
      ];
    }

    const sortMap = {
      newest: { createdAt: -1 },
      oldest: { createdAt: 1 },
      name_asc: { projectName: 1 },
      name_desc: { projectName: -1 },
      updated: { updatedAt: -1 },
    };

    const [projects, summaryAgg] = await Promise.all([
      Project.find(filter)
        .sort(sortMap[String(sort)] || sortMap.newest)
        .populate('blueprint', 'originalFileName fileFormat fileSize secureUrl resourceType storageProvider cloudinaryPublicId uploadedAt')
        .populate('generatedModel', 'secureUrl fileSize format storageProvider modelMetadata createdAt')
        .populate('latestJob', 'jobStatus currentStage progress errorMessage')
        .lean(),
      Project.aggregate([
        { $match: { userId: req.authUser._id } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
    ]);

    const counts = { total: 0, completed: 0, processing: 0, queued: 0, failed: 0, uploaded: 0, draft: 0 };
    for (const row of summaryAgg) {
      counts.total += row.count;
      if (row._id in counts) counts[row._id] = row.count;
    }

    // Refresh signed URLs if using authenticated Cloudinary delivery
    const hydrated = projects.map((p) => {
      if (p.blueprint?.storageProvider === 'cloudinary') {
        p.blueprint.secureUrl = getAccessibleAssetUrl({
          publicId: p.blueprint.cloudinaryPublicId,
          resourceType: p.blueprint.resourceType,
          storageProvider: 'cloudinary',
          fallbackUrl: p.blueprint.secureUrl,
        });
      }
      return p;
    });

    res.json({
      success: true,
      data: {
        projects: hydrated,
        summary: {
          totalProjects: counts.total,
          completedReconstructions: counts.completed,
          processingProjects: counts.processing + counts.queued,
          failedProjects: counts.failed,
        },
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function getProjectById(req, res, next) {
  try {
    const id = assertObjectId(req.params.id, 'project ID');
    const project = await Project.findOne({ _id: id, userId: req.authUser._id })
      .populate('blueprint')
      .populate('generatedModel')
      .populate('structuralData')
      .populate('latestJob')
      .lean();
    if (!project) {
      throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Project not found or access denied.');
    }
    res.json({ success: true, data: project });
  } catch (err) {
    next(err);
  }
}

export async function updateProject(req, res, next) {
  try {
    const id = assertObjectId(req.params.id, 'project ID');
    const parsed = updateProjectSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ApiError(400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid update payload.');
    }
    const project = await Project.findOneAndUpdate(
      { _id: id, userId: req.authUser._id },
      { $set: parsed.data },
      { new: true, runValidators: true }
    );
    if (!project) {
      throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Project not found or access denied.');
    }
    res.json({ success: true, data: project });
  } catch (err) {
    next(err);
  }
}

export async function deleteProject(req, res, next) {
  try {
    const id = assertObjectId(req.params.id, 'project ID');
    const project = await Project.findOne({ _id: id, userId: req.authUser._id });
    if (!project) {
      throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Project not found or access denied.');
    }

    const [blueprints, models, recs] = await Promise.all([
      Blueprint.find({ projectId: project._id }),
      GeneratedModel.find({ projectId: project._id }),
      Reconstruction.find({ projectId: project._id }),
    ]);

    const cleanupTasks = [];
    for (const bp of blueprints) {
      cleanupTasks.push(deleteAsset({ publicId: bp.cloudinaryPublicId, resourceType: bp.resourceType, storageProvider: bp.storageProvider }));
    }
    for (const gm of models) {
      cleanupTasks.push(deleteAsset({ publicId: gm.cloudinaryPublicId, resourceType: 'raw', storageProvider: gm.storageProvider }));
    }
    for (const rec of recs) {
      if (rec.previewPublicId) {
        cleanupTasks.push(deleteAsset({ publicId: rec.previewPublicId, resourceType: 'image', storageProvider: rec.previewStorageProvider || 'cloudinary' }));
      }
    }
    await Promise.allSettled(cleanupTasks);

    await Promise.all([
      Blueprint.deleteMany({ projectId: project._id }),
      GeneratedModel.deleteMany({ projectId: project._id }),
      Reconstruction.deleteMany({ projectId: project._id }),
      ProcessingJob.deleteMany({ projectId: project._id }),
      Project.deleteOne({ _id: project._id }),
      removeReconstructionJob(project._id),
    ]);
    clearProjectEvent(project._id);

    res.json({ success: true, data: { deletedId: String(project._id) } });
  } catch (err) {
    next(err);
  }
}
