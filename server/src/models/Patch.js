import mongoose from 'mongoose'

const attemptSchema = new mongoose.Schema(
  {
    n: Number,
    strategy: { type: String, enum: ['rule', 'llm'] },
    ruleId: String,
    diff: String,
    passed: Boolean,
    failedStep: String,
    description: String,
    steps: mongoose.Schema.Types.Mixed,
    log: String,
    at: { type: Date, default: Date.now },
  },
  { _id: false },
)

const patchSchema = new mongoose.Schema(
  {
    finding: { type: mongoose.Schema.Types.ObjectId, ref: 'Finding', required: true, index: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    file: String,
    strategy: { type: String, enum: ['rule', 'llm', 'none'], default: 'rule' },
    ruleId: String,
    diff: String,
    originalCode: String,
    patchedCode: String,
    attempts: { type: Number, default: 0 },
    history: [attemptSchema],
    status: {
      type: String,
      enum: ['queued', 'generating', 'verifying', 'verified', 'failed', 'needs_manual_review'],
      default: 'queued',
    },
    applied: { type: Boolean, default: false },
    baseSha: String, // content hash of the file this patch was generated against
    commitSha: String, // content hash written to the patched tree (compare-and-swap)
    commitRev: Number,
    verification: { type: mongoose.Schema.Types.ObjectId, ref: 'Verification' },
    explanation: { type: mongoose.Schema.Types.ObjectId, ref: 'Explanation' },
    error: String,
  },
  { timestamps: true },
)

export const Patch = mongoose.model('Patch', patchSchema)
