import mongoose from 'mongoose';

const projectSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    projectName: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, trim: true, maxlength: 600, default: '' },
    blueprint: { type: mongoose.Schema.Types.ObjectId, ref: 'Blueprint', default: null },
    status: {
      type: String,
      enum: ['draft', 'uploaded', 'queued', 'processing', 'completed', 'failed'],
      default: 'draft',
      index: true,
    },
    generatedModel: { type: mongoose.Schema.Types.ObjectId, ref: 'GeneratedModel', default: null },
    structuralData: { type: mongoose.Schema.Types.ObjectId, ref: 'Reconstruction', default: null },
    latestJob: { type: mongoose.Schema.Types.ObjectId, ref: 'ProcessingJob', default: null },
    blueprintThumbnailUrl: { type: String, default: '' },
    previewThumbnailUrl: { type: String, default: '' },
    referenceWidthMeters: { type: Number, min: 2.5, max: 100, default: null },
    storageProvider: { type: String, enum: ['cloudinary', 'local-dev', null], default: null },
    stats: {
      roomsCount: { type: Number, default: 0 },
      wallsCount: { type: Number, default: 0 },
      doorsCount: { type: Number, default: 0 },
      windowsCount: { type: Number, default: 0 },
      areaSqM: { type: Number, default: 0 },
      widthM: { type: Number, default: 0 },
      lengthM: { type: Number, default: 0 },
      scaleVerified: { type: Boolean, default: false },
    },
  },
  { timestamps: true }
);

projectSchema.index({ userId: 1, createdAt: -1 });
projectSchema.index({ projectName: 'text', description: 'text' });

export const Project = mongoose.models.Project || mongoose.model('Project', projectSchema);
