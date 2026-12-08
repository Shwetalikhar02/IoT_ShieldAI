import mongoose from 'mongoose'

/** Distributed lease (mutual exclusion with expiry), e.g. one repair per (project, file) across all workers. */
const leaseSchema = new mongoose.Schema(
  {
    _id: String,
    owner: { type: String, required: true },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false },
)
// expired leases are also garbage-collected by MongoDB (TTL monitor runs ~every 60 s)
leaseSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 300 })

export const Lease = mongoose.model('Lease', leaseSchema)
