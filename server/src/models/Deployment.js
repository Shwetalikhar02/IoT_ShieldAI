import mongoose from 'mongoose'

const deploymentSchema = new mongoose.Schema(
  {
    patch: { type: mongoose.Schema.Types.ObjectId, ref: 'Patch' },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project' },
    device: { type: mongoose.Schema.Types.ObjectId, ref: 'Device', required: true },
    requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    status: { type: String, enum: ['queued', 'downloading', 'verifying', 'updated', 'failed'], default: 'queued' },
    progress: { type: Number, default: 0 },
    fromVersion: String,
    toVersion: String,
    checksum: String,
    error: String,
    stageTimestamps: {
      queued: Date,
      downloading: Date,
      verifying: Date,
      updated: Date,
      failed: Date,
    },
  },
  { timestamps: { createdAt: 'createdAt', updatedAt: 'updatedAt' } },
)

export const Deployment = mongoose.model('Deployment', deploymentSchema)
