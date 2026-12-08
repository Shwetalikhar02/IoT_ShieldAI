import { Router } from 'express'
import fs from 'node:fs/promises'
import path from 'node:path'
import mongoose from 'mongoose'
import { requireAuth } from '../middleware/auth.js'
import { asyncHandler } from '../utils/http.js'
import { config } from '../config.js'
import { llmStatus, isAvailable } from '../services/llm/client.js'
import { sandboxMode, toolAvailable } from '../services/sandbox.js'
import { queueMode, queueCounts } from '../queue.js'
import { clusterState } from '../services/cluster.js'
import { render as renderMetrics } from '../services/metrics.js'
import { objectStats } from '../services/store/objects.js'

const r = Router()

r.get('/health', (req, res) => res.json({ ok: true, db: mongoose.connection.readyState === 1, queue: queueMode(), time: new Date().toISOString() }))

r.get('/system', requireAuth, asyncHandler(async (req, res) => {
  const tmp = config.storageDir
  await fs.mkdir(tmp, { recursive: true })
  const tools = {}
  for (const t of ['gcc', 'g++', 'clang', 'cppcheck', 'flawfinder', 'clang-tidy']) tools[t] = await toolAvailable(t, tmp)
  if (req.query.checkLlm) await isAvailable()
  res.json({ sandbox: sandboxMode(), queue: queueMode(), llm: llmStatus(), tools, maxAttempts: config.repair.maxAttempts })
}))

/** Live view of the processing cluster: every API/worker node (heartbeat) and queue depths. */
r.get('/cluster', requireAuth, asyncHandler(async (req, res) => {
  res.json({ ...(await clusterState()), objects: objectStats() })
}))

/** Prometheus scrape endpoint for this node. Protect with METRICS_TOKEN (Bearer) when exposed publicly. */
r.get('/metrics', asyncHandler(async (req, res) => {
  if (process.env.METRICS_TOKEN && req.headers.authorization !== `Bearer ${process.env.METRICS_TOKEN}`) return res.status(401).end()
  const counts = await queueCounts()
  const o = objectStats()
  const gauges = [
    { name: 'shield_queue_jobs', help: 'Jobs per queue and state (cluster-wide with BullMQ)', samples: Object.entries(counts).flatMap(([q, c]) => Object.entries(c).map(([state, value]) => ({ labels: { queue: q, state }, value }))) },
    { name: 'shield_object_store_ops', help: 'Object store operations on this node', samples: ['puts', 'dedupedPuts', 'gets', 'cacheHits', 'bytesWritten'].map((k) => ({ labels: { op: k, backend: o.backend }, value: o[k] })) },
    { name: 'shield_process_rss_bytes', help: 'Resident memory', samples: [{ labels: {}, value: process.memoryUsage().rss }] },
  ]
  res.type('text/plain; version=0.0.4').send(renderMetrics(gauges))
}))

r.get('/samples', requireAuth, asyncHandler(async (req, res) => {
  const out = []
  for (const d of await fs.readdir(config.samplesDir, { withFileTypes: true }).catch(() => [])) {
    if (!d.isDirectory()) continue
    let meta = {}
    try {
      meta = JSON.parse(await fs.readFile(path.join(config.samplesDir, d.name, 'shieldai.json'), 'utf8'))
    } catch { /* no manifest */ }
    out.push({ id: d.name, name: meta.name || d.name, description: meta.description || '' })
  }
  res.json({ samples: out })
}))

export default r
