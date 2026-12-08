import mongoose from 'mongoose'
import { treeHash } from '../services/store/treehash.js'

const fileSchema = new mongoose.Schema(
  { path: String, size: Number, loc: Number, language: String },
  { _id: false },
)

// one entry of an immutable file tree; content lives in the object store under its SHA-256
const treeEntrySchema = new mongoose.Schema({ path: String, sha256: String, size: Number }, { _id: false })

const projectSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    source: { type: String, enum: ['upload', 'zip', 'github', 'paste', 'sample'], default: 'upload' },
    sourceUrl: String,
    files: [fileSchema],
    originalTree: [treeEntrySchema],
    patchedTree: [treeEntrySchema],
    // bumped on every patched-tree commit; lets readers detect concurrent change
    patchedRev: { type: Number, default: 0 },
    // patches whose commit landed in patchedTree, written in the same atomic update as the file
    appliedPatches: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Patch' }],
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

// API responses carry tree identities, not the full file manifests
projectSchema.set('toJSON', {
  transform: (_doc, ret) => {
    if (ret.originalTree) ret.originalTreeHash = treeHash(ret.originalTree)
    if (ret.patchedTree) ret.patchedTreeHash = treeHash(ret.patchedTree)
    delete ret.originalTree
    delete ret.patchedTree
    delete ret.appliedPatches
    return ret
  },
})

export const Project = mongoose.model('Project', projectSchema)
