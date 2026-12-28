import mongoose from 'mongoose';

const logEntrySchema = new mongoose.Schema(
  {
    stage: { type: String, required: true },
    message: { type: String, required: true },
    level: { type: String, enum: ['info', 'warning', 'error'], default: 'info' },
    timestamp: { type: Date, default: Date.now },
  },
  { _id: false }
);

const processingJobSchema = new mongoose.Schema(
  {
    projectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    bullJobId: { type: String, default: null },
    jobStatus: {
      type: String,
      enum: ['queued', 'active', 'completed', 'failed'],
      default: 'queued',
      index: true,
    },
    currentStage: { type: String, default: 'uploading_blueprint' },
    progress: { type: Number, min: 0, max: 100, default: 0 },
    processingLogs: { type: [logEntrySchema], default: [] },
    errorMessage: { type: String, default: null },
    attempts: { type: Number, default: 0 },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

export const ProcessingJob = mongoose.models.ProcessingJob || mongoose.model('ProcessingJob', processingJobSchema);
