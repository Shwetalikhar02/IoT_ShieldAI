/**
 * Job queue: BullMQ on Redis when REDIS_URL is reachable, otherwise an in-process
 * FIFO queue with the same add()/process() contract so the demo never breaks.
 */
import { Queue, Worker } from 'bullmq'
import IORedis from 'ioredis'
import { config } from './config.js'
import { logger } from './utils/logger.js'

const handlers = new Map()
const queues = new Map()
let mode = 'memory'
let connection = null

async function tryRedis() {
  if (!config.redisUrl) return false
  const probe = new IORedis(config.redisUrl, { maxRetriesPerRequest: 1, lazyConnect: true, connectTimeout: 3000, retryStrategy: () => null })
  probe.on('error', () => {})
  try {
    await probe.connect()
    await probe.ping()
    await probe.quit()
    return true
  } catch (e) {
    logger.warn(`Redis unavailable at ${config.redisUrl} (${e.message}); using in-process queue`)
    probe.disconnect()
    return false
  }
}

class MemoryQueue {
  constructor(name, concurrency) {
    this.name = name
    this.concurrency = concurrency
    this.pending = []
    this.active = 0
  }
  async add(_jobName, data) {
    this.pending.push(data)
    setImmediate(() => this.#drain())
    return { id: `${this.name}-${Date.now()}` }
  }
  #drain() {
    while (this.active < this.concurrency && this.pending.length) {
      const data = this.pending.shift()
      this.active++
      const fn = handlers.get(this.name)
      Promise.resolve()
        .then(() => fn({ data, name: this.name }))
        .catch((e) => logger.error(`[queue:${this.name}]`, e))
        .finally(() => {
          this.active--
          this.#drain()
        })
    }
  }
}

/** Register queues and their processors, then start workers. */
export async function initQueues(defs) {
  const useRedis = await tryRedis()
  mode = useRedis ? 'bullmq' : 'memory'
  if (useRedis) connection = new IORedis(config.redisUrl, { maxRetriesPerRequest: null })
  for (const { name, concurrency = 1, processor } of defs) {
    handlers.set(name, processor)
    if (useRedis) {
      queues.set(name, new Queue(name, { connection, defaultJobOptions: { removeOnComplete: 200, removeOnFail: 200 } }))
      const w = new Worker(name, async (job) => processor(job), { connection, concurrency })
      w.on('failed', (job, err) => logger.error(`[bullmq:${name}] job ${job?.id} failed: ${err.message}`))
    } else {
      queues.set(name, new MemoryQueue(name, concurrency))
    }
  }
  logger.info(`Job queue mode: ${mode}`)
}

export function enqueue(name, data) {
  const q = queues.get(name)
  if (!q) throw new Error(`Queue ${name} not initialised`)
  return q.add(name, data)
}

export const queueMode = () => mode
