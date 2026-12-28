import { Project } from '../models/Project.js';
import { Blueprint } from '../models/Blueprint.js';
import { ProcessingJob } from '../models/ProcessingJob.js';
import { Reconstruction } from '../models/Reconstruction.js';
import { GeneratedModel } from '../models/GeneratedModel.js';
import { readAssetBuffer, uploadAssetBuffer, deleteAsset } from '../config/cloudinary.js';
import { callAiReconstruct } from './aiEngineClient.js';
import { generateHouseGlb, validateGlbBuffer } from './glbGenerator.js';
import { publishProjectEvent } from './eventBus.js';

/**
 * Core asynchronous 10-stage reconstruction runner executed by BullMQ worker
 * (or local dev in-memory runner when Redis is unavailable).
 * Never reports 'completed' until the generated GLB is validated, uploaded, and persisted.
 */
export async function executeReconstructionPipeline({ projectId, jobId, userId }) {
  const project = await Project.findById(projectId);
  if (!project) {
    throw new Error(`Project ${projectId} no longer exists.`);
  }
  const job = await ProcessingJob.findById(jobId);
  if (!job) {
    throw new Error(`ProcessingJob ${jobId} not found.`);
  }
  const blueprint = await Blueprint.findById(project.blueprint);
  if (!blueprint) {
    throw new Error('No blueprint is attached to this project.');
  }

  const pushProgress = async ({ stage, label, progress, message, level = 'info', status = 'active' }) => {
    const entry = { stage, message, level, timestamp: new Date() };
    job.jobStatus = status;
    job.currentStage = stage;
    job.progress = progress;
    job.processingLogs.push(entry);
    if (!job.startedAt && status === 'active') job.startedAt = new Date();
    await job.save();

    publishProjectEvent(projectId, {
      jobId: String(job._id),
      jobStatus: status,
      currentStage: stage,
      stageLabel: label,
      progress,
      log: entry,
    });
  };

  try {
    project.status = 'processing';
    await project.save();

    // Stage 1: Fetch uploaded blueprint from Cloudinary / storage
    await pushProgress({
      stage: 'uploading_blueprint',
      label: 'Uploading blueprint',
      progress: 8,
      message: `Loaded blueprint "${blueprint.originalFileName}" (${blueprint.fileFormat.toUpperCase()}, ${(blueprint.fileSize / 1024).toFixed(1)} KB) from ${blueprint.storageProvider}.`,
    });

    const fileBuffer = await readAssetBuffer({
      publicId: blueprint.cloudinaryPublicId,
      secureUrl: blueprint.secureUrl,
      storageProvider: blueprint.storageProvider,
      resourceType: blueprint.resourceType,
      fileFormat: blueprint.fileFormat,
    });

    // Stage 2: Preprocess & send to Python FastAPI AI engine
    await pushProgress({
      stage: 'preprocessing_blueprint',
      label: 'Preprocessing blueprint',
      progress: 18,
      message: 'Sending blueprint to Python OpenCV / PyMuPDF / Gemini Vision engine...',
    });

    const aiResult = await callAiReconstruct({
      fileBuffer,
      fileName: blueprint.originalFileName,
      mimeType: blueprint.mimeType,
      projectName: project.projectName,
      referenceWidthMeters: project.referenceWidthMeters,
    });

    const structural = aiResult.structuralJSON;
    const stageLogs = Array.isArray(aiResult.stageLogs) ? aiResult.stageLogs : [];

    // Surface real Python stage telemetry
    await pushProgress({
      stage: 'detecting_walls',
      label: 'Detecting walls and boundaries',
      progress: 34,
      message:
        stageLogs.find((s) => s.stage === 'detecting_walls')?.message ||
        `Detected ${structural.walls?.length || 0} wall segments.`,
    });

    await pushProgress({
      stage: 'identifying_rooms',
      label: 'Identifying rooms',
      progress: 46,
      message:
        stageLogs.find((s) => s.stage === 'identifying_rooms')?.message ||
        `Identified ${structural.rooms?.length || 0} interior room polygon(s).`,
    });

    await pushProgress({
      stage: 'detecting_doors_windows',
      label: 'Detecting doors and windows',
      progress: 56,
      message:
        stageLogs.find((s) => s.stage === 'detecting_openings')?.message ||
        `Detected ${structural.doors?.length || 0} door(s) and ${structural.windows?.length || 0} window(s).`,
    });

    await pushProgress({
      stage: 'extracting_dimensions',
      label: 'Extracting architectural dimensions',
      progress: 65,
      message:
        stageLogs.find((s) => s.stage === 'extracting_dimensions')?.message ||
        `Scale source: ${structural.scale?.source} (verified: ${structural.scale?.verified}).`,
      level: structural.metadata?.geminiUsed ? 'info' : 'warning',
    });

    // Stage 7: Persist Reconstruction structural JSON in MongoDB
    await pushProgress({
      stage: 'generating_structural_representation',
      label: 'Generating structural representation',
      progress: 74,
      message: `Saving validated structural JSON (${structural.bounds.width.toFixed(1)}m × ${structural.bounds.length.toFixed(1)}m, ${aiResult.validationWarnings?.length || 0} warning(s)).`,
    });

    // Upload real rendered 2D preview PNG thumbnail to Cloudinary archiverse/previews
    let previewAsset = null;
    if (aiResult.previewPngBase64) {
      const previewBuf = Buffer.from(aiResult.previewPngBase64, 'base64');
      previewAsset = await uploadAssetBuffer({
        buffer: previewBuf,
        originalFileName: `${project.projectName}-preview.png`,
        folderKey: 'previews',
        resourceType: 'image',
        mimeType: 'image/png',
      });
    }

    const latestRec = await Reconstruction.findOne({ projectId: project._id }).sort({ version: -1 });
    const nextVersion = latestRec ? latestRec.version + 1 : 1;

    const reconstruction = await Reconstruction.create({
      projectId: project._id,
      userId,
      version: nextVersion,
      structuralJSON: structural,
      measuredDimensions: aiResult.measuredDimensions || structural.measuredDimensions || {},
      estimatedDimensions: aiResult.estimatedDimensions || structural.estimatedDimensions || {},
      validationWarnings: aiResult.validationWarnings || structural.warnings || [],
      reconstructionMetadata: {
        ...structural.metadata,
        preprocessMetrics: aiResult.preprocessMetrics,
        scale: structural.scale,
      },
      previewPublicId: previewAsset?.publicId || '',
      previewUrl: previewAsset?.secureUrl || '',
      previewStorageProvider: previewAsset?.storageProvider || null,
    });

    // Stage 8: Procedural 3D Geometry + GLB compilation
    await pushProgress({
      stage: 'constructing_3d_geometry',
      label: 'Constructing 3D geometry',
      progress: 84,
      message: 'Generating procedural walls with real door/window openings, floors, ceiling, roof, and room-aware furniture...',
    });

    const { buffer: glbBuffer, metadata: glbMeta } = generateHouseGlb(structural);

    // Stage 9: PBR Materials applied inside GLB
    await pushProgress({
      stage: 'applying_materials',
      label: 'Applying materials',
      progress: 90,
      message: `Embedded ${glbMeta.materialsCount} PBR materials (${glbMeta.meshCount} meshes, ${glbMeta.triangleCount} triangles, ${glbMeta.furnitureCount} furniture items).`,
    });

    // Stage 10: Validate GLB binary and upload to Cloudinary archiverse/generated-models
    const glbValidation = validateGlbBuffer(glbBuffer);
    if (!glbValidation.valid) {
      throw new Error(`Generated GLB failed integrity validation: ${glbValidation.error}`);
    }

    await pushProgress({
      stage: 'validating_generated_model',
      label: 'Validating generated model',
      progress: 95,
      message: `GLB 2.0 validated (${(glbBuffer.length / 1024).toFixed(1)} KB, ${glbValidation.nodeCount} nodes). Uploading to persistent storage...`,
    });

    const modelAsset = await uploadAssetBuffer({
      buffer: glbBuffer,
      originalFileName: `${project.projectName}-v${nextVersion}.glb`,
      folderKey: 'generatedModels',
      resourceType: 'raw',
      mimeType: 'model/gltf-binary',
    });

    // Remove previous generated model asset cleanly after new upload succeeds
    if (project.generatedModel) {
      const prevModel = await GeneratedModel.findById(project.generatedModel);
      if (prevModel) {
        await deleteAsset({
          publicId: prevModel.cloudinaryPublicId,
          resourceType: 'raw',
          storageProvider: prevModel.storageProvider,
        }).catch(() => {});
      }
    }

    const generatedModel = await GeneratedModel.create({
      projectId: project._id,
      userId,
      cloudinaryPublicId: modelAsset.publicId,
      secureUrl: modelAsset.secureUrl,
      resourceType: 'raw',
      storageProvider: modelAsset.storageProvider,
      format: 'glb',
      fileSize: modelAsset.fileSize,
      modelMetadata: {
        ...glbMeta,
        validation: glbValidation,
        reconstructionVersion: nextVersion,
      },
    });

    const totalArea = (structural.rooms || []).reduce((sum, r) => sum + (Number(r.area) || 0), 0);
    project.status = 'completed';
    project.structuralData = reconstruction._id;
    project.generatedModel = generatedModel._id;
    project.latestJob = job._id;
    if (previewAsset?.secureUrl) {
      project.previewThumbnailUrl = previewAsset.secureUrl;
    }
    project.storageProvider = modelAsset.storageProvider;
    project.stats = {
      roomsCount: (structural.rooms || []).length,
      wallsCount: (structural.walls || []).length,
      doorsCount: (structural.doors || []).length,
      windowsCount: (structural.windows || []).length,
      areaSqM: Number(totalArea.toFixed(1)),
      widthM: Number((structural.bounds?.width || 0).toFixed(2)),
      lengthM: Number((structural.bounds?.length || 0).toFixed(2)),
      scaleVerified: Boolean(structural.scale?.verified),
    };
    await project.save();

    job.completedAt = new Date();
    job.errorMessage = null;
    await pushProgress({
      stage: 'completed',
      label: 'Reconstruction complete',
      progress: 100,
      status: 'completed',
      message: `3D house model saved and verified (${(glbBuffer.length / 1024).toFixed(1)} KB GLB). Ready for preview and walkthrough.`,
    });

    return { project, reconstruction, generatedModel };
  } catch (err) {
    const errMsg = err?.message || 'Unexpected reconstruction error.';
    console.error(`[reconstruction] Project ${projectId} failed:`, errMsg);

    job.jobStatus = 'failed';
    job.errorMessage = errMsg;
    job.completedAt = new Date();
    job.processingLogs.push({
      stage: job.currentStage || 'failed',
      message: errMsg,
      level: 'error',
      timestamp: new Date(),
    });
    await job.save().catch(() => {});

    project.status = 'failed';
    await project.save().catch(() => {});

    publishProjectEvent(projectId, {
      jobId: String(job._id),
      jobStatus: 'failed',
      currentStage: job.currentStage,
      stageLabel: 'Reconstruction failed',
      progress: job.progress,
      errorMessage: errMsg,
      log: { stage: job.currentStage, message: errMsg, level: 'error', timestamp: new Date() },
    });

    throw err;
  }
}
