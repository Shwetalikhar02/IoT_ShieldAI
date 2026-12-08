/**
 * Job queue: BullMQ on Redis when REDIS_URL is reachable, otherwise an in-process FIFO queue with the
 * same add()/process() contract so the demo never breaks.
 *
 * With BullMQ the producer (API) and the consumers (workers) can be different processes on different
 * hosts: any number of `ROLE=worker` processes compete for jobs. A worker that dies mid-job stops
 * renewing the job lock, BullMQ marks the job stalled and redelivers it to another worker; processors
 * are idempotent so a redelivery is safe.
 */
import os from 'node:os'
import { Queue, Worker } from 'bullmq'
import IORedis from 'ioredis'
import { config } from './config.js'
import { logger } from './utils/logger.js'
import { inc, observe } from './services/metrics.js'

const handlers = new Map()
const queues = new Map()
let mode = 'memory'
let connection = null
let consuming = []

/** Per-process job accounting, published by the node heartbeat. */
const local = {} // queue -> {concurrency, active, completed, failed, totalMs}
const activeJobs = new Map() // jobKey -> {queue, jobId, label, since}
export const localQueueStats = () => ({ queues: JSON.parse(JSON.stringify(local)), activeJobs: [...activeJobs.values()] })

export async function redisReachable() {
  if (!config.redisUrl) return false
  const probe = new IORedis(config.redisUrl, { maxRetriesPerRequest: 1, lazyConnect: true, connectTimeout: 3000, retryStrategy: () => null })
  probe.on('error', () => {})
  try {
    await probe.connect()
    await probe.ping()
    await probe.quit()
    return true
  } catch (e) {
    logger.warn(`Redis unavailable at ${config.redisUrl} (${e.message})`)
    probe.disconnect()
    return false
  }
}

function instrument(name, processor) {
  return async (job) => {
    const k = `${name}:${job.id}:${Math.random()}`
    const label = job.data?.label || job.data?.findingId || job.data?.scanId || ''
    activeJobs.set(k, { queue: name, jobId: String(job.id), label, since: new Date() })
    local[name].active++
    const t0 = Date.now()
    let ok = false
    try {
      const r = await processor(job)
      ok = true
      return r
    } finally {
      const ms = Date.now() - t0
      activeJobs.delete(k)
      local[name].active--
      local[name][ok ? 'completed' : 'failed']++
      local[name].totalMs += ms
      inc('shield_jobs_total', { queue: name, status: ok ? 'completed' : 'failed', node: os.hostname() }, 1, 'Jobs processed by this node')
      observe('shield_job_seconds', { queue: name }, ms / 1000, 'Job processing time')
    }
  }
}

class MemoryQueue {
  constructor(name, concurrency) {
    this.name = name
    this.concurrency = concurrency
    this.pending = []
    this.active = 0
    this.seq = 0
  }
  async add(_jobName, data) {
    const id = `${this.name}-${++this.seq}`
    this.pending.push({ id, data })
    setImmediate(() => this.#drain())
    return { id }
  }
  #drain() {
    while (this.active < this.concurrency && this.pending.length) {
      const job = this.pending.shift()
      this.active++
      Promise.resolve()
        .then(() => handlers.get(this.name)({ ...job, name: this.name }))
        .catch((e) => logger.error(`[queue:${this.name}]`, e))
        .finally(() => {
          this.active--
          this.#drain()
        })
    }
  }
  async counts() {
    return { waiting: this.pending.length, active: this.active, delayed: 0, failed: local[this.name]?.failed || 0, completed: local[this.name]?.completed || 0 }
  }
}

/**
 * Register queues. `consume` decides whether this process also runs the processors.
 * Without Redis there is no way to hand jobs to another process, so we always consume.
 */
export async function initQueues(defs, { consume = true } = {}) {
  const useRedis = await redisReachable()
  if (!useRedis && config.redisUrl) logger.warn('Falling back to the in-process queue')
  mode = useRedis ? 'bullmq' : 'memory'
  if (!useRedis && !consume) {
    logger.warn('ROLE=api without Redis: no separate workers can receive jobs, so this process will run them itself')
    consume = true
  }
  if (useRedis) connection = new IORedis(config.redisUrl, { maxRetriesPerRequest: null })
  consuming = consume ? defs.map((d) => d.name) : []
  for (const { name, concurrency = 1, processor, attempts = 2 } of defs) {
    handlers.set(name, instrument(name, processor))
    local[name] = { concurrency: consume ? concurrency : 0, active: 0, completed: 0, failed: 0, totalMs: 0 }
    if (useRedis) {
      queues.set(name, new Queue(name, {
        connection,
        defaultJobOptions: { attempts, backoff: { type: 'exponential', delay: 5000 }, removeOnComplete: 500, removeOnFail: 500 },
      }))
      if (consume) {
        // lockDuration: a job whose worker stops renewing for this long is considered stalled and redelivered
        const w = new Worker(name, handlers.get(name), { connection, concurrency, lockDuration: 30000, stalledInterval: 15000, maxStalledCount: 2 })
        w.on('failed', (job, err) => logger.error(`[bullmq:${name}] job ${job?.id} failed (attempt ${job?.attemptsMade}): ${err.message}`))
        w.on('stalled', (id) => logger.warn(`[bullmq:${name}] job ${id} stalled; redelivering`))
      }
    } else {
      queues.set(name, new MemoryQueue(name, concurrency))
    }
  }
  logger.info(`Job queue mode: ${mode}; ${consume ? `consuming ${consuming.join(', ')}` : 'producer only'}`)
}

/**
 * Enqueue a job. `jobId` makes the add idempotent across API replicas and client retries
 * (BullMQ ignores an add whose id already exists).
 */
export function enqueue(name, data, { jobId } = {}) {
  const q = queues.get(name)
  if (!q) throw new Error(`Queue ${name} not initialised`)
  return q.add(name, data, jobId ? { jobId } : undefined)
}

export async function queueCounts() {
  const out = {}
  for (const [name, q] of queues) {
    out[name] = q instanceof MemoryQueue ? await q.counts() : await q.getJobCounts('waiting', 'active', 'delayed', 'failed', 'completed')
  }
  return out
}

export const queueMode = () => mode
export const consumedQueues = () => consuming
export const redisConnection = () => connection
