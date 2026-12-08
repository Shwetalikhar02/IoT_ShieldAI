import { Router } from 'express'
import { Scan, Finding, Patch, Project } from '../models/index.js'
import { requireAuth, requireRole, canReadProject, canWriteProject } from '../middleware/auth.js'
import { asyncHandler, HttpError } from '../utils/http.js'
import { enqueue } from '../queue.js'

const r = Router()
r.use(requireAuth)

async function loadScan(req, write = false) {
  const scan = await Scan.findById(req.params.id)
  if (!scan) throw new HttpError(404, 'Scan not found')
  const project = await Project.findById(scan.project)
  if (!(write ? canWriteProject(req.user, project) : canReadProject(req.user, project))) throw new HttpError(403, 'Forbidden')
  return { scan, project }
}

r.get('/:id', asyncHandler(async (req, res) => res.json({ scan: (await loadScan(req)).scan })))

r.get('/:id/findings', asyncHandler(async (req, res) => {
  const { scan } = await loadScan(req)
  const q = { scan: scan._id }
  for (const k of ['severity', 'cwe', 'file', 'status', 'tool']) if (req.query[k]) q[k === 'tool' ? 'tools' : k] = req.query[k]
  res.json({ findings: await Finding.find(q).sort({ rank: 1 }).populate('patch', 'status strategy attempts ruleId'), scan })
}))

/** Queue repair for every open finding of the scan ("Fix All"). */
r.post('/:id/repair-all', requireRole('admin', 'developer'), asyncHandler(async (req, res) => {
  const { scan, project } = await loadScan(req, true)
  const findings = await Finding.find({ scan: scan._id, status: { $in: ['open', 'manual_review'] } }).sort({ rank: 1 })
  const queued = []
  for (const f of findings) queued.push(await queueRepair(f, project, { forceLlm: false }))
  res.status(202).json({ queued: queued.length, patches: queued.map((p) => p._id) })
}))

export async function queueRepair(finding, project, opts = {}) {
  let patch = finding.patch ? await Patch.findById(finding.patch) : null
  if (!patch) patch = await Patch.create({ finding: finding._id, project: project._id, file: finding.file, status: 'queued' })
  else Object.assign(patch, { status: 'queued', error: undefined })
  await patch.save()
  // a new repair request is a new commit intent (exactly-once applies per request, see commitPatchedFile)
  await Project.updateOne({ _id: project._id }, { $pull: { appliedPatches: patch._id } })
  finding.status = 'fixing'
  finding.patch = patch._id
  await finding.save()
  await enqueue('repair', { findingId: String(finding._id), patchId: String(patch._id), label: `${finding.cwe} ${finding.file}:${finding.line}`, ...opts })
  return patch
}

export default r
