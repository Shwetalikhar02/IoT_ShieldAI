import mongoose from 'mongoose'

const toolRunSchema = new mongoose.Schema(
  { name: String, available: Boolean, findings: Number, durationMs: Number, error: String },
  { _id: false },
)

const scanSchema = new mongoose.Schema(
  {
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    status: { type: String, enum: ['queued', 'running', 'completed', 'failed'], default: 'queued' },
    tools: [toolRunSchema],
    progress: { type: Number, default: 0 },
    error: String,
    startedAt: Date,
    finishedAt: Date,
    scoreBefore: Number,
    summary: { critical: Number, high: Number, medium: Number, low: Number, total: Number },
  },
  { timestamps: true },
)

export const Scan = mongoose.model('Scan', scanSchema)
