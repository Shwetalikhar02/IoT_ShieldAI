import mongoose from 'mongoose'

export const SEVERITIES = ['critical', 'high', 'medium', 'low']

const findingSchema = new mongoose.Schema(
  {
    scan: { type: mongoose.Schema.Types.ObjectId, ref: 'Scan', required: true, index: true },
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true, index: true },
    file: { type: String, required: true },
    line: { type: Number, required: true },
    column: Number,
    function: String,
    cwe: String,
    title: String,
    severity: { type: String, enum: SEVERITIES, default: 'medium' },
    tool: String, // primary tool
    tools: [String], // all tools that reported it (after dedupe)
    ruleId: String,
    snippet: String,
    description: String,
    confidence: { type: Number, default: 0.8 },
    llmReview: String,
    rank: Number,
    status: { type: String, enum: ['open', 'fixing', 'fixed', 'manual_review', 'false_positive'], default: 'open' },
    patch: { type: mongoose.Schema.Types.ObjectId, ref: 'Patch' },
  },
  { timestamps: true },
)

export const Finding = mongoose.model('Finding', findingSchema)
