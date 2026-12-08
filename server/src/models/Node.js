import mongoose from 'mongoose'

/** A running API or worker process; refreshed by heartbeat, removed by TTL when it stops beating. */
const nodeSchema = new mongoose.Schema(
  {
    _id: String,
    role: { type: String, enum: ['all', 'api', 'worker'] },
    host: String,
    pid: Number,
    startedAt: Date,
    lastSeen: { type: Date, index: { expireAfterSeconds: 120 } },
    sandboxMode: String,
    queueMode: String,
    consumes: [String],
    queues: mongoose.Schema.Types.Mixed, // { scan: { concurrency, active, completed, failed, totalMs } }
    activeJobs: [{ _id: false, queue: String, jobId: String, label: String, since: Date }],
    rssMb: Number,
    load1: Number,
    cpus: Number,
  },
  { versionKey: false },
)

export const Node = mongoose.model('Node', nodeSchema)
