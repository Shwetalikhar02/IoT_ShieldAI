import { Router } from 'express'
import bcrypt from 'bcryptjs'
import { User, ROLES } from '../models/index.js'
import { requireAuth, requireRole, signToken } from '../middleware/auth.js'
import { asyncHandler, HttpError } from '../utils/http.js'

const r = Router()
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

r.post('/register', asyncHandler(async (req, res) => {
  const { name, email, password } = req.body || {}
  let { role } = req.body || {}
  if (!name || !email || !password) throw new HttpError(400, 'name, email and password are required')
  if (!EMAIL.test(email)) throw new HttpError(400, 'Invalid email address')
  if (String(password).length < 8) throw new HttpError(400, 'Password must be at least 8 characters')
  if (await User.findOne({ email: email.toLowerCase() })) throw new HttpError(409, 'An account with this email already exists')
  // self-registration may pick developer or viewer; the very first account becomes admin
  const first = (await User.countDocuments()) === 0
  role = first ? 'admin' : role === 'viewer' ? 'viewer' : 'developer'
  const user = await User.create({ name, email, role, passwordHash: await bcrypt.hash(password, 10) })
  res.status(201).json({ token: signToken(user), user: user.toSafeJSON() })
}))

r.post('/login', asyncHandler(async (req, res) => {
  const { email, password } = req.body || {}
  const user = email && (await User.findOne({ email: String(email).toLowerCase() }))
  if (!user || !(await bcrypt.compare(String(password || ''), user.passwordHash))) throw new HttpError(401, 'Invalid email or password')
  res.json({ token: signToken(user), user: user.toSafeJSON() })
}))

r.get('/me', requireAuth, (req, res) => res.json({ user: req.user.toSafeJSON() }))

// --- admin user management (RBAC)
r.get('/users', requireAuth, requireRole('admin'), asyncHandler(async (req, res) => {
  res.json({ users: (await User.find().sort({ createdAt: 1 })).map((u) => u.toSafeJSON()) })
}))

r.patch('/users/:id', requireAuth, requireRole('admin'), asyncHandler(async (req, res) => {
  const { role } = req.body || {}
  if (!ROLES.includes(role)) throw new HttpError(400, `role must be one of ${ROLES.join(', ')}`)
  if (String(req.params.id) === String(req.user._id) && role !== 'admin') throw new HttpError(400, 'You cannot demote yourself')
  const u = await User.findByIdAndUpdate(req.params.id, { role }, { returnDocument: 'after' })
  if (!u) throw new HttpError(404, 'User not found')
  res.json({ user: u.toSafeJSON() })
}))

export default r
