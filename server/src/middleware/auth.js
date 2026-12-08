import jwt from 'jsonwebtoken'
import { config } from '../config.js'
import { User } from '../models/index.js'

export function signToken(user) {
  return jwt.sign({ sub: String(user._id), role: user.role }, config.jwtSecret, { expiresIn: config.jwtExpiresIn })
}

export function verifyToken(token) {
  return jwt.verify(token, config.jwtSecret)
}

function extractToken(req) {
  const h = req.headers.authorization || ''
  if (h.startsWith('Bearer ')) return h.slice(7)
  if (req.query && typeof req.query.token === 'string') return req.query.token // for file downloads via <a href>
  return null
}

export async function requireAuth(req, res, next) {
  try {
    const token = extractToken(req)
    if (!token) return res.status(401).json({ error: 'Authentication required' })
    const payload = verifyToken(token)
    const user = await User.findById(payload.sub)
    if (!user) return res.status(401).json({ error: 'User no longer exists' })
    req.user = user
    next()
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' })
  }
}

/** RBAC: requireRole('admin', 'developer') */
export const requireRole = (...roles) => (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Authentication required' })
  if (!roles.includes(req.user.role)) {
    return res.status(403).json({ error: `Forbidden: requires role ${roles.join(' or ')}` })
  }
  next()
}

/** Read access: admin & viewer see everything, developers see their own projects. */
export function canReadProject(user, project) {
  if (!project) return false
  if (user.role === 'admin' || user.role === 'viewer') return true
  return String(project.owner?._id || project.owner) === String(user._id)
}

export function canWriteProject(user, project) {
  if (!project) return false
  if (user.role === 'admin') return true
  if (user.role === 'developer') return String(project.owner?._id || project.owner) === String(user._id)
  return false
}
