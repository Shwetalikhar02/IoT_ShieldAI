import { Router } from 'express'
import { Patch, Project, Verification, Explanation } from '../models/index.js'
import { requireAuth, canReadProject } from '../middleware/auth.js'
import { asyncHandler, HttpError } from '../utils/http.js'

const r = Router()
r.use(requireAuth)

async function load(req) {
  const patch = await Patch.findById(req.params.id).populate('finding')
  if (!patch) throw new HttpError(404, 'Patch not found')
  const project = await Project.findById(patch.project)
  if (!canReadProject(req.user, project)) throw new HttpError(403, 'Forbidden')
  return patch
}

r.get('/:id', asyncHandler(async (req, res) => res.json({ patch: await load(req) })))

r.get('/:id/verification', asyncHandler(async (req, res) => {
  const patch = await load(req)
  const verification = patch.verification ? await Verification.findById(patch.verification) : null
  const history = await Verification.find({ patch: patch._id }).sort({ attempt: 1 }).select('attempt passed compile.status sanitizer.status staticRescan.status functional.status performance.status createdAt')
  res.json({ verification, history, patchStatus: patch.status })
}))

r.get('/:id/explanation', asyncHandler(async (req, res) => {
  const patch = await load(req)
  res.json({ explanation: await Explanation.findOne({ patch: patch._id }) })
}))

export default r
