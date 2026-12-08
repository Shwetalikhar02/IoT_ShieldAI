import { Server } from 'socket.io'
import { config } from './config.js'
import { verifyToken } from './middleware/auth.js'
import { logger } from './utils/logger.js'

let io = null

export function initSocket(httpServer) {
  io = new Server(httpServer, {
    cors: { origin: config.clientUrl, credentials: true },
  })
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
  logger.info('Socket.io ready')
  return io
}

/** Emit an event to everyone watching a project. */
export function emitProject(projectId, event, payload) {
  if (!io) return
  io.to(`project:${projectId}`).emit(event, { projectId: String(projectId), ...payload, at: Date.now() })
}

export function emitFleet(event, payload) {
  if (!io) return
  io.to('fleet').emit(event, { ...payload, at: Date.now() })
}
