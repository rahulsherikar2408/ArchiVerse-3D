import { Project } from '../models/Project.js';
import { Blueprint } from '../models/Blueprint.js';
import { deleteAsset, getAccessibleAssetUrl, uploadAssetBuffer } from '../config/cloudinary.js';
import { ApiError } from '../middleware/auth.js';
import { validateUploadedBlueprintFile } from '../middleware/upload.js';
import { assertObjectId } from '../utils/validation.js';

export async function uploadBlueprint(req, res, next) {
  try {
    const fileFormat = validateUploadedBlueprintFile(req.file);
    const projectName = String(req.body.projectName || '').trim();
    const description = String(req.body.description || '').trim().slice(0, 600);
    const refRaw = req.body.referenceWidthMeters;
    const referenceWidthMeters =
      refRaw !== undefined && refRaw !== '' && Number.isFinite(Number(refRaw))
        ? Math.min(100, Math.max(2.5, Number(refRaw)))
        : null;

    let project = null;
    if (req.body.projectId) {
      const pid = assertObjectId(req.body.projectId, 'project ID');
      project = await Project.findOne({ _id: pid, userId: req.authUser._id });
      if (!project) {
        throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Target project not found or access denied.');
      }
    } else {
      const name = projectName || req.file.originalname.replace(/\.[^/.]+$/, '').slice(0, 80) || 'Untitled House';
      project = await Project.create({
        userId: req.authUser._id,
        projectName: name,
        description,
        referenceWidthMeters,
        status: 'draft',
      });
    }

    // PDF blueprints MUST use Cloudinary 'raw', images use 'image'
    const resourceType = fileFormat === 'pdf' ? 'raw' : 'image';
    const asset = await uploadAssetBuffer({
      buffer: req.file.buffer,
      originalFileName: req.file.originalname,
      folderKey: 'blueprints',
      resourceType,
      mimeType: req.file.mimetype,
    });

    // Replace existing blueprint asset cleanly if re-uploading
    if (project.blueprint) {
      const oldBp = await Blueprint.findById(project.blueprint);
      if (oldBp) {
        await deleteAsset({
          publicId: oldBp.cloudinaryPublicId,
          resourceType: oldBp.resourceType,
          storageProvider: oldBp.storageProvider,
        }).catch(() => {});
        await Blueprint.deleteOne({ _id: oldBp._id });
      }
    }

    const blueprint = await Blueprint.create({
      projectId: project._id,
      userId: req.authUser._id,
      originalFileName: req.file.originalname,
      cloudinaryPublicId: asset.publicId,
      secureUrl: asset.secureUrl,
      resourceType,
      storageProvider: asset.storageProvider,
      fileFormat,
      mimeType: req.file.mimetype,
      fileSize: asset.fileSize,
    });

    project.blueprint = blueprint._id;
    project.status = 'uploaded';
    project.storageProvider = asset.storageProvider;
    if (resourceType === 'image') {
      project.blueprintThumbnailUrl = asset.secureUrl;
    }
    if (referenceWidthMeters !== null) {
      project.referenceWidthMeters = referenceWidthMeters;
    }
    await project.save();

    res.status(201).json({
      success: true,
      data: {
        project,
        blueprint,
        storageProvider: asset.storageProvider,
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function getBlueprintByProject(req, res, next) {
  try {
    const projectId = assertObjectId(req.params.projectId, 'project ID');
    const project = await Project.findOne({ _id: projectId, userId: req.authUser._id });
    if (!project) {
      throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Project not found or access denied.');
    }
    const blueprint = await Blueprint.findOne({ projectId: project._id, userId: req.authUser._id }).lean();
    if (!blueprint) {
      throw new ApiError(404, 'BLUEPRINT_NOT_FOUND', 'No blueprint uploaded for this project yet.');
    }
    blueprint.secureUrl = getAccessibleAssetUrl({
      publicId: blueprint.cloudinaryPublicId,
      resourceType: blueprint.resourceType,
      storageProvider: blueprint.storageProvider,
      fallbackUrl: blueprint.secureUrl,
    });
    res.json({ success: true, data: blueprint });
  } catch (err) {
    next(err);
  }
}

export async function deleteBlueprintById(req, res, next) {
  try {
    const id = assertObjectId(req.params.id, 'blueprint ID');
    const blueprint = await Blueprint.findOne({ _id: id, userId: req.authUser._id });
    if (!blueprint) {
      throw new ApiError(404, 'BLUEPRINT_NOT_FOUND', 'Blueprint not found or access denied.');
    }
    await deleteAsset({
      publicId: blueprint.cloudinaryPublicId,
      resourceType: blueprint.resourceType,
      storageProvider: blueprint.storageProvider,
    }).catch(() => {});

    await Project.updateOne(
      { _id: blueprint.projectId, blueprint: blueprint._id },
      { $set: { blueprint: null, blueprintThumbnailUrl: '', status: 'draft' } }
    );
    await Blueprint.deleteOne({ _id: blueprint._id });

    res.json({ success: true, data: { deletedId: String(blueprint._id) } });
  } catch (err) {
    next(err);
  }
}
