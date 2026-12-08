import { Router } from 'express'
import { Finding, Project } from '../models/index.js'
import { requireAuth, requireRole, canReadProject, canWriteProject } from '../middleware/auth.js'
import { asyncHandler, HttpError } from '../utils/http.js'
import { queueRepair } from './scans.js'
import { refreshProjectScore } from '../services/pipeline.js'

const r = Router()
r.use(requireAuth)

async function load(req, write = false) {
  const finding = await Finding.findById(req.params.id).populate('patch')
  if (!finding) throw new HttpError(404, 'Finding not found')
  const project = await Project.findById(finding.project)
  if (!(write ? canWriteProject(req.user, project) : canReadProject(req.user, project))) throw new HttpError(403, 'Forbidden')
  return { finding, project }
}

r.get('/:id', asyncHandler(async (req, res) => res.json({ finding: (await load(req)).finding })))

r.post('/:id/repair', requireRole('admin', 'developer'), asyncHandler(async (req, res) => {
  const { finding, project } = await load(req, true)
  if (finding.status === 'fixing') throw new HttpError(409, 'A repair for this finding is already running')
  if (finding.status === 'fixed') throw new HttpError(409, 'This finding is already fixed')
  if (finding.status === 'false_positive') throw new HttpError(409, 'Finding is marked as a false positive')
  const f = await Finding.findById(finding._id)
  const patch = await queueRepair(f, project, { forceLlm: Boolean(req.body?.forceLlm) })
  res.status(202).json({ patch })
}))

/** Triage: mark false positive / reopen. */
r.patch('/:id', requireRole('admin', 'developer'), asyncHandler(async (req, res) => {
  const { finding, project } = await load(req, true)
  const { status } = req.body || {}
  if (!['open', 'false_positive'].includes(status)) throw new HttpError(400, 'status must be open or false_positive')
  if (['fixing', 'fixed'].includes(finding.status)) throw new HttpError(409, `Cannot change a ${finding.status} finding`)
  await Finding.updateOne({ _id: finding._id }, { status })
  await refreshProjectScore(project._id)
  res.json({ finding: await Finding.findById(finding._id) })
}))

export default r
