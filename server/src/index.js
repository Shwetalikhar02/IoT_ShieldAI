/**
 * Process entry point. ROLE selects what this process does:
 *   all    (default) HTTP API + Socket.io + job workers in one process: single-node / free hosting
 *   api    HTTP API + Socket.io; only enqueues jobs (needs Redis to hand them to workers)
 *   worker job consumer only: scans, repairs, sandboxed verification; scale out by running more
 * All roles share MongoDB (metadata, object store, leases, node registry) and Redis (queues, events).
 */
import http from 'node:http'
import fs from 'node:fs/promises'
import path from 'node:path'
import { config } from './config.js'
import { connectDb } from './db.js'
import { createApp } from './app.js'
import { initSocket, initEmitter } from './socket.js'
import { startWorkers } from './workers/index.js'
import { redisReachable, queueMode } from './queue.js'
import { seed } from './seed.js'
import { sandboxMode } from './services/sandbox.js'
import { llmStatus } from './services/llm/client.js'
import { startHeartbeat } from './services/cluster.js'
import { migrateLegacyProjects, gcSnapshots } from './services/store/trees.js'
import { dedupeGridfs } from './services/store/objects.js'
import { NODE_ID } from './services/coordination.js'
import { logger } from './utils/logger.js'
import { Project, Finding, Patch, Scan, Node } from './models/index.js'

/**
 * In-process queue: jobs die with the process, so anything in flight at startup is orphaned.
 * With BullMQ, in-flight jobs belong to live workers (or will be redelivered when stalled), so only
 * work that has made no progress for a long time and holds no lease is reclaimed.
 */
async function recoverInterrupted() {
  if (queueMode() === 'memory') {
    await Finding.updateMany({ status: 'fixing' }, { status: 'open' })
    await Patch.updateMany({ status: { $in: ['queued', 'generating', 'verifying'] } }, { status: 'needs_manual_review', error: 'Interrupted by server restart' })
    await Scan.updateMany({ status: { $in: ['queued', 'running'] } }, { status: 'failed', error: 'Interrupted by server restart' })
    await Project.updateMany({ status: { $in: ['scanning', 'repairing'] } }, { status: 'created' })
  }
}

async function reapStale() {
  const cutoff = new Date(Date.now() - 30 * 60000)
  const stale = await Patch.find({ status: { $in: ['queued', 'generating', 'verifying'] }, updatedAt: { $lt: cutoff } }, '_id finding')
  if (!stale.length) return
  await Patch.updateMany({ _id: { $in: stale.map((p) => p._id) } }, { status: 'needs_manual_review', error: 'Job lost (no progress for 30 minutes)' })
  await Finding.updateMany({ _id: { $in: stale.map((p) => p.finding) }, status: 'fixing' }, { status: 'manual_review' })
  logger.warn(`Reaped ${stale.length} stale repair(s)`)
}

async function main() {
  await fs.mkdir(config.storageDir, { recursive: true })
  await connectDb()
  const redis = await redisReachable()
  logger.info(`Node ${NODE_ID} starting as ROLE=${config.role}; object store: ${config.objectStore}`)

  if (config.role === 'worker') {
    if (!redis) throw new Error('ROLE=worker needs a reachable REDIS_URL (jobs and events travel through Redis)')
    if (config.objectStore === 'fs') logger.warn('OBJECT_STORE=fs on a worker: files are only shared if every node mounts the same STORAGE_DIR')
    initEmitter()
    await startWorkers({ consume: true })
    sandboxMode()
    await startHeartbeat()
    logger.info(`Worker ready (scan x${config.workers.scan}, repair x${config.workers.repair})`)
  } else {
    await startWorkers({ consume: config.role === 'all' })
    await recoverInterrupted()
    const migrated = await migrateLegacyProjects(path.join(config.storageDir, 'projects'))
    if (migrated) logger.info(`Imported ${migrated} legacy project(s) into the object store`)
    if (config.seedOnStart) await seed()
    const app = createApp()
    const server = http.createServer(app)
    initSocket(server, { redis: queueMode() === 'bullmq' })
    sandboxMode()
    await startHeartbeat()
    const llm = llmStatus()
    logger.info(`LLM: ${llm.configured ? `${llm.provider} ${llm.model} @ ${llm.url}` : 'not configured -> rule-based repair only'}`)
    server.listen(config.port, () => logger.info(`IoT ShieldAI API listening on http://localhost:${config.port}`))
    // housekeeping on API nodes
    setInterval(() => {
      reapStale().catch(() => {})
      dedupeGridfs().catch(() => {})
      Node.deleteMany({ lastSeen: { $lt: new Date(Date.now() - 120000) } }).catch(() => {})
    }, 60000).unref()
  }
  setInterval(() => gcSnapshots().catch(() => {}), 10 * 60000).unref()
}

main().catch((e) => {
  logger.error('Fatal startup error:', e.message)
  process.exit(1)
})
