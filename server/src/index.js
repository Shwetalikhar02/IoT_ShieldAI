import http from 'node:http'
import fs from 'node:fs/promises'
import { config } from './config.js'
import { connectDb } from './db.js'
import { createApp } from './app.js'
import { initSocket } from './socket.js'
import { startWorkers } from './workers/index.js'
import { seed } from './seed.js'
import { sandboxMode } from './services/sandbox.js'
import { llmStatus } from './services/llm/client.js'
import { logger } from './utils/logger.js'
import { Project, Finding, Patch, Scan } from './models/index.js'

async function recoverInterrupted() {
  // jobs held in an in-process queue are lost on restart: release anything left mid-flight
  await Finding.updateMany({ status: 'fixing' }, { status: 'open' })
  await Patch.updateMany({ status: { $in: ['queued', 'generating', 'verifying'] } }, { status: 'needs_manual_review', error: 'Interrupted by server restart' })
  await Scan.updateMany({ status: { $in: ['queued', 'running'] } }, { status: 'failed', error: 'Interrupted by server restart' })
  await Project.updateMany({ status: { $in: ['scanning', 'repairing'] } }, { status: 'created' })
}

async function main() {
  await fs.mkdir(config.storageDir, { recursive: true })
  await connectDb()
  await recoverInterrupted()
  if (config.seedOnStart) await seed()
  const app = createApp()
  const server = http.createServer(app)
  initSocket(server)
  await startWorkers()
  sandboxMode()
  const llm = llmStatus()
  logger.info(`LLM: ${llm.configured ? `${llm.provider} ${llm.model} @ ${llm.url}` : 'not configured -> rule-based repair only'}`)
  server.listen(config.port, () => logger.info(`IoT ShieldAI API listening on http://localhost:${config.port}`))
}

main().catch((e) => {
  logger.error('Fatal startup error:', e.message)
  process.exit(1)
})
