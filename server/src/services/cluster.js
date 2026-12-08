/** Node registry: every API/worker process heartbeats into MongoDB; dead nodes expire by TTL. */
import os from 'node:os'
import { Node } from '../models/index.js'
import { NODE_ID, ALIVE_MS } from './coordination.js'
import { localQueueStats, queueMode, consumedQueues, queueCounts } from '../queue.js'
import { sandboxMode } from './sandbox.js'
import { config } from '../config.js'
import { logger } from '../utils/logger.js'

const HEARTBEAT_MS = 5000
const startedAt = new Date()
let timer = null

async function beat() {
  const { queues, activeJobs } = localQueueStats()
  await Node.updateOne(
    { _id: NODE_ID },
    {
      $set: {
        role: config.role,
        host: os.hostname(),
        pid: process.pid,
        startedAt,
        lastSeen: new Date(),
        sandboxMode: sandboxMode(),
        queueMode: queueMode(),
        consumes: consumedQueues(),
        queues,
        activeJobs,
        rssMb: Math.round(process.memoryUsage().rss / 1048576),
        load1: Math.round(os.loadavg()[0] * 100) / 100,
        cpus: os.cpus().length,
      },
    },
    { upsert: true },
  )
}

export async function startHeartbeat() {
  await beat()
  timer = setInterval(() => beat().catch((e) => logger.warn('heartbeat failed', e.message)), HEARTBEAT_MS)
  timer.unref()
  const bye = async () => {
    clearInterval(timer)
    await Node.deleteOne({ _id: NODE_ID }).catch(() => {})
    process.exit(0)
  }
  process.once('SIGTERM', bye)
  process.once('SIGINT', bye)
}

export async function clusterState() {
  const cutoff = Date.now() - ALIVE_MS
  const nodes = (await Node.find().sort({ startedAt: 1 }).lean()).map((n) => ({ ...n, id: n._id, alive: new Date(n.lastSeen).getTime() >= cutoff }))
  return { self: NODE_ID, queueMode: queueMode(), objectStore: config.objectStore, queues: await queueCounts(), nodes }
}
