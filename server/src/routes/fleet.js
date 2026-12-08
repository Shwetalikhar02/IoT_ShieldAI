import { Router } from 'express'
import { Device, Deployment, Patch, Project } from '../models/index.js'
import { requireAuth, requireRole, canWriteProject } from '../middleware/auth.js'
import { asyncHandler, HttpError } from '../utils/http.js'
import { startDeployment, DEMO_DEVICES } from '../services/fleet/index.js'
import { emitFleet } from '../socket.js'

export const devices = Router()
export const deployments = Router()
devices.use(requireAuth)
deployments.use(requireAuth)

devices.get('/', asyncHandler(async (req, res) => {
  res.json({ devices: await Device.find().sort({ name: 1 }).populate('lastProject', 'name') })
}))

devices.post('/', requireRole('admin'), asyncHandler(async (req, res) => {
  const { name, type, location, firmwareVersion } = req.body || {}
  if (!name) throw new HttpError(400, 'name is required')
  res.status(201).json({ device: await Device.create({ name, type, location, firmwareVersion }) })
}))

/** Reset the virtual fleet to its initial firmware versions (demo replays). */
devices.post('/reset', requireRole('admin', 'developer'), asyncHandler(async (req, res) => {
  await Device.deleteMany({})
  await Device.insertMany(DEMO_DEVICES.map((d) => ({ ...d, status: 'online' })))
  emitFleet('fleet:reset', {})
  res.json({ devices: await Device.find().sort({ name: 1 }) })
}))

deployments.get('/', asyncHandler(async (req, res) => {
  res.json({ deployments: await Deployment.find().sort({ createdAt: -1 }).limit(50).populate('device', 'name type').populate('project', 'name') })
}))

deployments.post('/', requireRole('admin', 'developer'), asyncHandler(async (req, res) => {
  const { patchId, projectId, deviceIds } = req.body || {}
  let patch = null
  let project = null
  if (patchId) {
    patch = await Patch.findById(patchId)
    if (!patch) throw new HttpError(404, 'Patch not found')
    if (patch.status !== 'verified') throw new HttpError(400, 'Only verified patches can be deployed')
    project = await Project.findById(patch.project)
  } else if (projectId) {
    project = await Project.findById(projectId)
  }
  if (!project) throw new HttpError(400, 'patchId or projectId is required')
  if (!canWriteProject(req.user, project)) throw new HttpError(403, 'Forbidden')
  if (!patch && !(await Patch.exists({ project: project._id, status: 'verified' }))) throw new HttpError(400, 'This project has no verified patches to deploy yet')
  const deps = await startDeployment({ project, patch, deviceIds, user: req.user })
  res.status(202).json({ deployments: deps })
}))
