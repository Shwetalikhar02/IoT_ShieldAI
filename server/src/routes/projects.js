import { Router } from 'express'
import multer from 'multer'
import fs from 'node:fs/promises'
import { Project, Scan, Finding, Patch } from '../models/index.js'
import { requireAuth, requireRole, canReadProject, canWriteProject } from '../middleware/auth.js'
import { asyncHandler, HttpError } from '../utils/http.js'
import { config } from '../config.js'
import { createProject } from '../services/projects.js'
import { projectDir, languageOf } from '../services/storage.js'
import { readTreeFile, zipTree } from '../services/store/trees.js'
import { enqueue } from '../queue.js'
import { collectReport, toMarkdown, toPdf } from '../services/report/index.js'
import { severitySummary } from '../services/scanner/score.js'

const r = Router()
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.uploadMaxMb * 1024 * 1024, files: 200 } })

export async function loadProject(req, write = false) {
  const project = await Project.findById(req.params.id).populate('owner', 'name email')
  if (!project) throw new HttpError(404, 'Project not found')
  if (!(write ? canWriteProject(req.user, project) : canReadProject(req.user, project))) throw new HttpError(403, write ? 'You cannot modify this project' : 'You cannot access this project')
  return project
}

async function stats(project) {
  if (!project.lastScan) return { findings: null }
  const findings = await Finding.find({ scan: project.lastScan }, 'severity status cwe')
  const open = findings.filter((f) => !['fixed', 'false_positive'].includes(f.status))
  return {
    findings: severitySummary(findings.filter((f) => f.status !== 'false_positive')),
    open: severitySummary(open),
    fixed: findings.filter((f) => f.status === 'fixed').length,
    manualReview: findings.filter((f) => f.status === 'manual_review').length,
  }
}

r.use(requireAuth)

r.get('/', asyncHandler(async (req, res) => {
  const q = req.user.role === 'developer' ? { owner: req.user._id } : {}
  const projects = await Project.find(q, { originalTree: 0, patchedTree: 0 }).sort({ updatedAt: -1 }).populate('owner', 'name email').lean()
  const out = []
  for (const p of projects) out.push({ ...p, files: undefined, fileCount: p.files.length, stats: await stats(p) })
  res.json({ projects: out })
}))

r.post('/', requireRole('admin', 'developer'), upload.array('files'), asyncHandler(async (req, res) => {
  const b = req.body || {}
  const project = await createProject({
    owner: req.user._id, name: b.name, description: b.description, uploadedFiles: req.files || [],
    githubUrl: b.githubUrl || undefined, pasted: b.code || undefined, pastedName: b.filename, sample: b.sample || undefined,
  })
  if (b.autoScan === 'true' || b.autoScan === true) {
    const scan = await Scan.create({ project: project._id, requestedBy: req.user._id })
    await enqueue('scan', { scanId: String(scan._id), label: `scan ${project.name}` }, { jobId: `scan-${scan._id}` })
  }
  res.status(201).json({ project })
}))

r.get('/:id', asyncHandler(async (req, res) => {
  const project = await loadProject(req)
  const scan = project.lastScan ? await Scan.findById(project.lastScan) : null
  res.json({ project, lastScan: scan, stats: await stats(project), canWrite: canWriteProject(req.user, project) })
}))

r.delete('/:id', asyncHandler(async (req, res) => {
  const project = await loadProject(req, true)
  const scans = await Scan.find({ project: project._id }, '_id')
  await Finding.deleteMany({ scan: { $in: scans.map((s) => s._id) } })
  await Patch.deleteMany({ project: project._id })
  await Scan.deleteMany({ project: project._id })
  await project.deleteOne()
  await fs.rm(projectDir(project._id), { recursive: true, force: true })
  res.json({ ok: true })
}))

r.get('/:id/file', asyncHandler(async (req, res) => {
  const project = await loadProject(req)
  const rel = String(req.query.path || '')
  if (!project.files.some((f) => f.path === rel)) throw new HttpError(404, 'File not found')
  const version = req.query.version === 'original' ? 'original' : 'patched'
  const content = await readTreeFile(version === 'original' ? project.originalTree : project.patchedTree, rel)
  if (content === null) throw new HttpError(404, 'File not found')
  res.json({ path: rel, version, language: languageOf(rel), content })
}))

r.post('/:id/scan', requireRole('admin', 'developer'), asyncHandler(async (req, res) => {
  const project = await loadProject(req, true)
  if (project.status === 'scanning') throw new HttpError(409, 'A scan is already running')
  if (await Finding.exists({ project: project._id, status: 'fixing' })) throw new HttpError(409, 'Repairs are in progress; wait for them to finish')
  const scan = await Scan.create({ project: project._id, requestedBy: req.user._id })
  project.status = 'scanning'
  await project.save()
  await enqueue('scan', { scanId: String(scan._id), label: `scan ${project.name}` }, { jobId: `scan-${scan._id}` })
  res.status(202).json({ scan })
}))

r.get('/:id/scans', asyncHandler(async (req, res) => {
  const project = await loadProject(req)
  res.json({ scans: await Scan.find({ project: project._id }).sort({ createdAt: -1 }).limit(20) })
}))

r.get('/:id/findings', asyncHandler(async (req, res) => {
  const project = await loadProject(req)
  if (!project.lastScan) return res.json({ findings: [], scan: null })
  const findings = await Finding.find({ scan: project.lastScan }).sort({ rank: 1 }).populate('patch', 'status strategy attempts ruleId')
  res.json({ findings, scan: await Scan.findById(project.lastScan) })
}))

r.get('/:id/patches', asyncHandler(async (req, res) => {
  const project = await loadProject(req)
  const patches = await Patch.find({ project: project._id }).sort({ updatedAt: -1 }).populate('finding', 'cwe file line severity title rank status').populate('verification')
  res.json({ patches })
}))

r.get('/:id/report', asyncHandler(async (req, res) => {
  const project = await loadProject(req)
  const data = await collectReport(project)
  const base = `${project.name.replace(/[^\w-]+/g, '_')}-shieldai-report`
  if (req.query.format === 'md' || req.query.format === 'markdown') {
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="${base}.md"`)
    return res.send(toMarkdown(data))
  }
  if (req.query.format === 'json') return res.json({ scoreBefore: data.scoreBefore, scoreAfter: data.scoreAfter, before: data.before, after: data.after, findings: data.findings.map(({ f, p, v, e }) => ({ finding: f, patch: p, verification: v, explanation: e })) })
  res.setHeader('Content-Type', 'application/pdf')
  res.setHeader('Content-Disposition', `attachment; filename="${base}.pdf"`)
  toPdf(data).pipe(res)
}))

r.get('/:id/download', asyncHandler(async (req, res) => {
  const project = await loadProject(req)
  const version = req.query.version === 'original' ? 'original' : 'patched'
  const buf = await zipTree(version === 'original' ? project.originalTree : project.patchedTree)
  res.setHeader('Content-Type', 'application/zip')
  res.setHeader('Content-Disposition', `attachment; filename="${project.name.replace(/[^\w-]+/g, '_')}-${version}.zip"`)
  res.send(buf)
}))

export default r
