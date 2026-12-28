import mongoose from 'mongoose';

const generatedModelSchema = new mongoose.Schema(
  {
    projectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    cloudinaryPublicId: { type: String, required: true },
    secureUrl: { type: String, required: true },
    resourceType: { type: String, enum: ['raw'], default: 'raw' },
    storageProvider: { type: String, enum: ['cloudinary', 'local-dev'], required: true },
    format: { type: String, default: 'glb' },
    fileSize: { type: Number, required: true, min: 1 },
    modelMetadata: { type: mongoose.Schema.Types.Mixed, default: {} },
    createdAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

export const GeneratedModel = mongoose.models.GeneratedModel || mongoose.model('GeneratedModel', generatedModelSchema);
