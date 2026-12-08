import mongoose from 'mongoose'

const deviceSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    type: { type: String, default: 'sensor' },
    location: String,
    firmwareVersion: { type: String, default: '1.0.0' },
    status: { type: String, enum: ['online', 'offline', 'updating', 'error'], default: 'online' },
    lastProject: { type: mongoose.Schema.Types.ObjectId, ref: 'Project' },
    lastSeen: { type: Date, default: Date.now },
  },
  { timestamps: true },
)

export const Device = mongoose.model('Device', deviceSchema)
