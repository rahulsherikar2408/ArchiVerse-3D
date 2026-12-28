import mongoose from 'mongoose';

const reconstructionSchema = new mongoose.Schema(
  {
    projectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    version: { type: Number, default: 1, min: 1 },
    structuralJSON: { type: mongoose.Schema.Types.Mixed, required: true },
    measuredDimensions: { type: mongoose.Schema.Types.Mixed, default: {} },
    estimatedDimensions: { type: mongoose.Schema.Types.Mixed, default: {} },
    validationWarnings: { type: [mongoose.Schema.Types.Mixed], default: [] },
    reconstructionMetadata: { type: mongoose.Schema.Types.Mixed, default: {} },
    previewPublicId: { type: String, default: '' },
    previewUrl: { type: String, default: '' },
    previewStorageProvider: { type: String, enum: ['cloudinary', 'local-dev', null], default: null },
  },
  { timestamps: true }
);

reconstructionSchema.index({ projectId: 1, version: -1 });

export const Reconstruction = mongoose.models.Reconstruction || mongoose.model('Reconstruction', reconstructionSchema);
