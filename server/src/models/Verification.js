import mongoose from 'mongoose'

const stepSchema = new mongoose.Schema(
  {
    status: { type: String, enum: ['pending', 'running', 'pass', 'fail', 'warn', 'skipped'], default: 'pending' },
    summary: String,
    log: String,
    metrics: mongoose.Schema.Types.Mixed,
    durationMs: Number,
  },
  { _id: false },
)

const verificationSchema = new mongoose.Schema(
  {
    patch: { type: mongoose.Schema.Types.ObjectId, ref: 'Patch', required: true, index: true },
    attempt: Number,
    compile: { type: stepSchema, default: () => ({}) },
    sanitizer: { type: stepSchema, default: () => ({}) },
    staticRescan: { type: stepSchema, default: () => ({}) },
    functional: { type: stepSchema, default: () => ({}) },
    performance: { type: stepSchema, default: () => ({}) },
    passed: Boolean,
    sandboxMode: String,
    harness: String, // manifest | main | auto-harness | none
    logs: String,
  },
  { timestamps: true },
)

export const Verification = mongoose.model('Verification', verificationSchema)
