/**
 * Realtime events. In the API process events go out through the Socket.io server; with Redis, the
 * redis adapter fans them out to every API replica. Worker processes have no HTTP server: they
 * publish through the redis emitter and whichever API replica holds the browser's socket delivers it.
 */
import { Server } from 'socket.io'
import IORedis from 'ioredis'
import { createAdapter } from '@socket.io/redis-adapter'
import { Emitter } from '@socket.io/redis-emitter'
import { config } from './config.js'
import { verifyToken } from './middleware/auth.js'
import { logger } from './utils/logger.js'

let io = null
let emitter = null

const redisClient = () => {
  const c = new IORedis(config.redisUrl, { maxRetriesPerRequest: null })
  c.on('error', (e) => logger.warn('socket redis:', e.message))
  return c
}

export function initSocket(httpServer, { redis = false } = {}) {
  io = new Server(httpServer, {
    cors: { origin: config.clientUrl, credentials: true },
  })
  if (redis) {
    const pub = redisClient()
    io.adapter(createAdapter(pub, pub.duplicate()))
  }
  io.use((socket, next) => {
    try {
      const token = socket.handshake.auth?.token || socket.handshake.query?.token
      socket.user = verifyToken(token)
      next()
    } catch {
      next(new Error('unauthorized'))
    }
  })
  io.on('connection', (socket) => {
    socket.join('fleet')
    socket.on('join', ({ projectId } = {}) => projectId && socket.join(`project:${projectId}`))
    socket.on('leave', ({ projectId } = {}) => projectId && socket.leave(`project:${projectId}`))
  })
  logger.info(`Socket.io ready${redis ? ' (redis adapter: events shared across API replicas and workers)' : ''}`)
  return io
}

/** For processes without an HTTP server (workers). */
export function initEmitter() {
  emitter = new Emitter(redisClient())
}

const target = () => io || emitter

/** Emit an event to everyone watching a project. */
export function emitProject(projectId, event, payload) {
  target()?.to(`project:${projectId}`).emit(event, { projectId: String(projectId), ...payload, at: Date.now() })
}

export function emitFleet(event, payload) {
  target()?.to('fleet').emit(event, { ...payload, at: Date.now() })
}
