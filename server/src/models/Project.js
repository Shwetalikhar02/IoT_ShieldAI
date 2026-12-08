import mongoose from 'mongoose'

const fileSchema = new mongoose.Schema(
  { path: String, size: Number, loc: Number, language: String },
  { _id: false },
)

const projectSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    source: { type: String, enum: ['upload', 'zip', 'github', 'paste', 'sample'], default: 'upload' },
    sourceUrl: String,
    files: [fileSchema],
    loc: { type: Number, default: 0 },
    language: { type: String, default: 'c' },
    status: { type: String, enum: ['created', 'scanning', 'scanned', 'repairing', 'repaired', 'error'], default: 'created' },
    lastScan: { type: mongoose.Schema.Types.ObjectId, ref: 'Scan' },
    scoreBefore: Number,
    scoreAfter: Number,
    firmwareVersion: { type: String, default: '1.0.0' },
  },
  { timestamps: true },
)

export const Project = mongoose.model('Project', projectSchema)
