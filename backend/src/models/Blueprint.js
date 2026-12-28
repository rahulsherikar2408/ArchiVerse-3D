import mongoose from 'mongoose';

const blueprintSchema = new mongoose.Schema(
  {
    projectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    originalFileName: { type: String, required: true, trim: true },
    cloudinaryPublicId: { type: String, required: true },
    secureUrl: { type: String, required: true },
    resourceType: { type: String, enum: ['image', 'raw'], required: true },
    storageProvider: { type: String, enum: ['cloudinary', 'local-dev'], required: true },
    fileFormat: { type: String, enum: ['pdf', 'jpg', 'jpeg', 'png'], required: true },
    mimeType: { type: String, required: true },
    fileSize: { type: Number, required: true, min: 1 },
    uploadedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

export const Blueprint = mongoose.models.Blueprint || mongoose.model('Blueprint', blueprintSchema);
