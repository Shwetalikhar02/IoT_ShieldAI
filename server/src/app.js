import express from 'express'
import cors from 'cors'
import morgan from 'morgan'
import path from 'node:path'
import fs from 'node:fs'
import multer from 'multer'
import { config, REPO_ROOT } from './config.js'
import { HttpError } from './utils/http.js'
import { logger } from './utils/logger.js'
import authRoutes from './routes/auth.js'
import projectRoutes from './routes/projects.js'
import scanRoutes from './routes/scans.js'
import findingRoutes from './routes/findings.js'
import patchRoutes from './routes/patches.js'
import systemRoutes from './routes/system.js'
import { devices, deployments } from './routes/fleet.js'
import { httpMetrics } from './services/metrics.js'

export function createApp() {
  const app = express()
  app.disable('x-powered-by')
  app.use(cors({ origin: config.clientUrl, credentials: true }))
  app.use(express.json({ limit: '5mb' }))
  app.use('/api', httpMetrics)
  if (config.nodeEnv !== 'test') app.use(morgan('dev', { skip: (req) => req.path === '/api/health' }))

  app.use('/api/auth', authRoutes)
  app.use('/api/projects', projectRoutes)
  app.use('/api/scans', scanRoutes)
  app.use('/api/findings', findingRoutes)
  app.use('/api/patches', patchRoutes)
  app.use('/api/devices', devices)
  app.use('/api/deployments', deployments)
  app.use('/api', systemRoutes)
  app.use('/api', (req, res) => res.status(404).json({ error: `No route ${req.method} ${req.originalUrl}` }))

  // optional single-host mode: serve the built client
  const dist = path.join(REPO_ROOT, 'client', 'dist')
  if (fs.existsSync(path.join(dist, 'index.html'))) {
    app.use(express.static(dist))
    app.get('*', (req, res) => res.sendFile(path.join(dist, 'index.html')))
  }

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof multer.MulterError) return res.status(413).json({ error: err.message })
    if (err.name === 'CastError') return res.status(400).json({ error: 'Invalid id' })
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Malformed JSON body' })
    const status = err instanceof HttpError ? err.status : 500
    if (status >= 500) logger.error(err)
    res.status(status).json({ error: status >= 500 ? 'Internal server error' : err.message, details: err.details })
  })
  return app
}
