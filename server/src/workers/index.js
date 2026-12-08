import { initQueues } from '../queue.js'
import { processScan, processRepair } from '../services/pipeline.js'

/** Scans may run in parallel; repairs are serialised (they rewrite the patched tree). */
export function startWorkers() {
  return initQueues([
    { name: 'scan', concurrency: 2, processor: processScan },
    { name: 'repair', concurrency: 1, processor: processRepair },
  ])
}
