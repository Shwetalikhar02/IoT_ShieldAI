import { Router } from 'express'
import fs from 'node:fs/promises'
import path from 'node:path'
import mongoose from 'mongoose'
import { requireAuth } from '../middleware/auth.js'
import { asyncHandler } from '../utils/http.js'
import { config } from '../config.js'
import { llmStatus, isAvailable } from '../services/llm/client.js'
import { sandboxMode, toolAvailable } from '../services/sandbox.js'
import { queueMode } from '../queue.js'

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
