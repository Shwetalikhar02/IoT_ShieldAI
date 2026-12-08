import { initQueues } from '../queue.js'
import { config } from '../config.js'
import { processScan, processRepair } from '../services/pipeline.js'

/**
 * Scans are read-only and run in parallel. Repairs also run in parallel, across files and across
 * nodes: each takes a lease on (project, file) and commits through compare-and-swap, so two repairs
 * of the same file are serialised and a stale write can never overwrite a newer fix.
 */
export function startWorkers({ consume = true } = {}) {
  return initQueues(
    [
      { name: 'scan', concurrency: config.workers.scan, processor: processScan },
      { name: 'repair', concurrency: config.workers.repair, processor: processRepair },
    ],
    { consume },
  )
}
