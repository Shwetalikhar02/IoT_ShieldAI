/**
 * Job processors: scan (Module 1) and repair -> verify -> retry -> explain (Modules 2-4).
 */
import path from 'node:path'
import { Project, Scan, Finding, Patch, Verification, Explanation } from '../models/index.js'
import { emitProject } from '../socket.js'
import { logger } from '../utils/logger.js'
import { config } from '../config.js'
import { analyzeDirectory } from './scanner/index.js'
import { securityScore, severitySummary } from './scanner/score.js'
import { loadManifest, SOURCE_EXT } from './storage.js'
import { checkout, resetPatched, commitPatchedFile, entryOf, isApplied } from './store/trees.js'
import { getText } from './store/objects.js'
import { withLease } from './coordination.js'
import { applyRuleFix } from './repair/rules.js'
import { llmRepair } from './repair/llmRepair.js'
import { unifiedDiff } from './repair/diff.js'
import { isAvailable as llmAvailable, chat, extractJson } from './llm/client.js'
import { verifyCandidate } from './verifier/index.js'
import { explainPatch } from './explain/index.js'

// ------------------------------------------------------------------ scoring
export async function refreshProjectScore(projectId) {
  const project = await Project.findById(projectId)
  if (!project?.lastScan) return null
  const findings = await Finding.find({ scan: project.lastScan })
  const open = findings.filter((f) => !['fixed', 'false_positive'].includes(f.status))
  project.scoreAfter = securityScore(open)
  const busy = findings.some((f) => f.status === 'fixing')
  if (!busy && project.status === 'repairing') project.status = open.length < findings.length ? 'repaired' : 'scanned'
  await project.save()
  emitProject(projectId, 'project:score', { scoreBefore: project.scoreBefore, scoreAfter: project.scoreAfter, open: severitySummary(open) })
  return project
}

// ------------------------------------------------------------------ scan
export async function processScan({ data }) {
  const scan = await Scan.findById(data.scanId)
  if (!scan) return
  const project = await Project.findById(scan.project)
  const pid = String(project._id)
  const progress = (p) => {
    scan.progress = p.percent
    emitProject(pid, 'scan:progress', { scanId: String(scan._id), ...p })
  }
  try {
    scan.status = 'running'
    scan.startedAt = new Date()
    await scan.save()
    project.status = 'scanning'
    await project.save()
    progress({ stage: 'start', percent: 2, message: `Scanning ${project.files.length} files (${project.loc} LOC)` })

    const root = await checkout(project.originalTree)
    const manifest = await loadManifest(root)
    const result = await analyzeDirectory(root, { manifest, onProgress: progress })
    let findings = result.findings

    if (config.llm.reviewFindings && findings.length && (await llmAvailable())) {
      progress({ stage: 'llm-review', percent: 90, message: 'LLM second-pass review of findings' })
      findings = await llmReview(findings).catch(() => findings)
    }

    // a new scan starts a new repair session: findings refer to the original code, so patches restart from it
    await resetPatched(pid)

    await Finding.deleteMany({ scan: scan._id })
    const docs = await Finding.insertMany(findings.map((f) => ({ ...f, scan: scan._id, project: project._id, tools: f.tools, status: f.status || 'open' })))
    const counted = docs.filter((f) => f.status !== 'false_positive')
    scan.tools = result.tools
    scan.status = 'completed'
    scan.finishedAt = new Date()
    scan.progress = 100
    scan.scoreBefore = securityScore(counted)
    scan.summary = severitySummary(counted)
    await scan.save()
    Object.assign(project, { status: 'scanned', lastScan: scan._id, scoreBefore: scan.scoreBefore, scoreAfter: scan.scoreBefore })
    await project.save()
    progress({ stage: 'done', percent: 100, message: `Scan complete: ${counted.length} findings, security score ${scan.scoreBefore}/100`, done: true, summary: scan.summary, score: scan.scoreBefore })
  } catch (e) {
    logger.error('scan failed', e)
    scan.status = 'failed'
    scan.error = e.message
    scan.finishedAt = new Date()
    await scan.save()
    project.status = 'error'
    await project.save()
    progress({ stage: 'error', percent: 100, message: `Scan failed: ${e.message}`, done: true, error: e.message })
  }
}

async function llmReview(findings) {
  const items = findings.slice(0, 40).map((f, i) => ({ i, cwe: f.cwe, file: f.file, line: f.line, code: f.snippet, msg: (f.description || '').slice(0, 200) }))
  const text = await chat([
    { role: 'system', content: 'You triage static-analysis findings in embedded C firmware. Answer with JSON only.' },
    { role: 'user', content: `For each finding decide if it is a true positive. Return a JSON array of {"i": number, "verdict": "true_positive"|"false_positive", "reason": "short"}.\n${JSON.stringify(items)}` },
  ], { maxTokens: 1200 })
  const arr = extractJson(text)
  if (!Array.isArray(arr)) return findings
  return findings.map((f, i) => {
    const v = arr.find((x) => x.i === i)
    if (!v) return f
    return { ...f, llmReview: `${v.verdict}: ${v.reason || ''}`.trim(), status: v.verdict === 'false_positive' && f.tools.length === 1 ? 'false_positive' : 'open' }
  })
}

// ------------------------------------------------------------------ repair
async function projectCode(tree) {
  const parts = []
  for (const e of tree) if (SOURCE_EXT.has(path.extname(e.path).toLowerCase())) parts.push(await getText(e.sha256))
  return parts.join('\n')
}

const MAX_COMMIT_RETRIES = 3

export async function processRepair({ data }) {
  const finding = await Finding.findById(data.findingId)
  if (!finding) return
  let patch = await Patch.findById(data.patchId)
  if (!patch) return
  // idempotent: a job redelivered after a worker crash (or a duplicate add) must not redo a committed fix
  if (patch.status === 'verified' && finding.status === 'fixed') return
  const pid = String(finding.project)
  const file = finding.file
  const emitR = (stage, extra = {}) =>
    emitProject(pid, 'repair:progress', { findingId: String(finding._id), patchId: String(patch._id), stage, status: patch.status, attempt: patch.attempts, strategy: patch.strategy, ...extra })

  try {
    await Project.updateOne({ _id: pid }, { $set: { status: 'repairing' } })
    let lastWaitEmit = 0
    const { result: outcome, waitedMs } = await withLease(`repair:${pid}:${file}`, () => repairWithCas({ finding, patch, pid, file, data, emitR }), {
      ttlMs: 60000,
      onTakeover: (dead) => {
        logger.warn(`repair ${finding._id}: lease on ${file} held by dead node ${dead}; taking over`)
        emitR('takeover', { message: `Worker ${dead} died while repairing ${file}; taking over its lease` })
      },
      onWait: (ms) => {
        if (ms - lastWaitEmit < 5000) return
        lastWaitEmit = ms
        emitR('waiting', { message: `Waiting for another repair of ${file} to finish (per-file lease)` })
      },
    })
    if (waitedMs > 1000) logger.info(`repair ${finding._id}: waited ${(waitedMs / 1000).toFixed(1)}s for lease on ${file}`)
    const { passedResult, lastCandidate } = outcome

    if (passedResult) {
      patch.status = 'verified'
      patch.applied = true
      finding.status = 'fixed'
    } else {
      patch.status = 'needs_manual_review'
      finding.status = 'manual_review'
      if (!lastCandidate) {
        patch.strategy = 'none'
        patch.diff = ''
      }
    }
    await patch.save()
    await finding.save()

    // ---------- explain (also for manual review: explains the bug)
    try {
      const v = patch.verification ? await Verification.findById(patch.verification) : null
      const e = await explainPatch({ finding, patch: { ...patch.toObject(), ruleDescription: lastCandidate?.description }, verification: v })
      const ex = await Explanation.findOneAndUpdate({ patch: patch._id }, { ...e, cwe: finding.cwe }, { upsert: true, returnDocument: 'after' })
      patch.explanation = ex._id
      await patch.save()
    } catch (e) {
      logger.warn('explanation failed', e.message)
    }
    await refreshProjectScore(pid)
    emitR('done', { message: patch.status === 'verified' ? 'Patch verified and applied' : 'Needs manual review', done: true })
  } catch (e) {
    logger.error('repair failed', e)
    patch.status = 'needs_manual_review'
    patch.error = e.message
    await patch.save()
    finding.status = 'manual_review'
    await finding.save()
    await refreshProjectScore(pid).catch(() => {})
    emitR('error', { message: `Repair crashed: ${e.message}`, done: true })
  }
}

/**
 * Generate + verify against an immutable snapshot of the patched tree, then commit with
 * compare-and-swap. If another worker changed the same file in between (only possible if the lease
 * expired), the commit is rejected and the repair is redone on top of the newer content.
 */
async function repairWithCas({ finding, patch, pid, file, data, emitR }) {
  let out = { passedResult: null, lastCandidate: null }
  for (let c = 1; c <= MAX_COMMIT_RETRIES; c++) {
    const project = await Project.findById(pid)
    const base = entryOf(project.patchedTree, file)
    if (!base) throw new Error(`${file} is not part of the project`)

    // Recovery: a previous delivery of this job committed its verified patch, then died before
    // recording the outcome. The commit record is atomic with the file change: finish, do not redo.
    if (isApplied(project, patch._id)) {
      logger.warn(`repair ${finding._id}: its patch was already committed by an interrupted delivery; completing it`)
      emitR('recovered', { message: 'Recovered a patch committed by a worker that crashed before finishing' })
      return { passedResult: { recovered: true }, lastCandidate: { cand: patch.patchedCode, strategy: patch.strategy, ruleId: patch.ruleId, description: patch.history?.at(-1)?.description } }
    }

    const [originalRoot, beforeRoot] = await Promise.all([checkout(project.originalTree), checkout(project.patchedTree)])
    const beforeContent = await getText(base.sha256)
    patch.originalCode = beforeContent
    patch.status = 'generating'
    patch.history = []
    patch.attempts = 0
    patch.baseSha = base.sha256
    await patch.save()
    emitR('start', { message: `Repairing ${finding.cwe} at ${file}:${finding.line}${c > 1 ? ` (rebased on newer ${file}, try ${c})` : ''}` })

    out = await runAttempts({ project, finding, patch, file, data, emitR, beforeContent, originalRoot, beforeRoot, code: await projectCode(project.patchedTree) })
    if (!out.passedResult) return out

    const commit = await commitPatchedFile(pid, file, base.sha256, out.lastCandidate.cand, patch._id)
    // fault injection for the recovery test: die between the commit and recording the outcome
    if (process.env.FAULT_INJECT === 'crash-after-commit' && commit.ok) {
      logger.warn('FAULT_INJECT: crashing after commit')
      process.kill(process.pid, 'SIGKILL')
    }
    if (commit.ok) {
      patch.commitSha = commit.sha
      patch.commitRev = commit.rev
      return out
    }
    logger.warn(`repair ${finding._id}: CAS conflict on ${file} (base ${base.sha256.slice(0, 8)}, now ${String(commit.current).slice(0, 8)}); redoing on new base`)
    emitR('conflict', { message: `${file} changed while this patch was being verified; re-running on the newer version` })
  }
  return { passedResult: null, lastCandidate: out.lastCandidate }
}

async function runAttempts({ project, finding, patch, file, data, emitR, beforeContent, originalRoot, beforeRoot, code }) {
  const pid = String(project._id)
  const maxAttempts = config.repair.maxAttempts
  const llmOk = await llmAvailable()
  const skipRules = []
  let feedback = null
  let previousRegion = null
  let lastCandidate = null
  let passedResult = null

  for (let n = 1; n <= maxAttempts; n++) {
    // ---------- generate candidate
    let cand = null
    let strategy = null
    let ruleId = null
    let description = ''
    const rule = data.forceLlm ? null : applyRuleFix(finding, beforeContent, code, skipRules)
    if (rule) {
      cand = rule.content
      strategy = 'rule'
      ruleId = rule.ruleId
      description = rule.description
      skipRules.push(rule.ruleId)
    } else if (llmOk) {
      patch.status = 'generating'
      await patch.save()
      emitR('llm', { message: `Asking ${config.llm.model} for a fix (attempt ${n}/${maxAttempts})` })
      try {
        const r = await llmRepair({ finding, content: beforeContent, file, feedback, previousAttempt: previousRegion })
        cand = r.content
        previousRegion = r.regionCode
        strategy = 'llm'
        description = `LLM (${config.llm.model}) rewrote ${finding.function ? `${finding.function}()` : 'the affected region'}.`
      } catch (e) {
        patch.history.push({ n, strategy: 'llm', passed: false, failedStep: 'generate', log: e.message, description: 'LLM generation failed' })
        patch.attempts = n
        await patch.save()
        emitR('attempt-failed', { message: `LLM attempt ${n} failed: ${e.message}` })
        feedback = `Your output could not be used: ${e.message}`
        continue
      }
    } else {
      const why = n === 1 ? 'No rule-based fix matches this pattern and the LLM endpoint is unavailable.' : 'Rule-based fix failed verification and the LLM endpoint is unavailable for further attempts.'
      patch.history.push({ n, strategy: 'rule', passed: false, failedStep: 'generate', log: why, description: why })
      emitR('no-candidate', { message: why })
      break
    }
    if (cand === beforeContent) {
      feedback = 'The returned code is identical to the vulnerable code.'
      continue
    }

    // ---------- verify
    lastCandidate = { cand, strategy, ruleId, description }
    patch.attempts = n
    patch.strategy = strategy
    patch.ruleId = ruleId
    patch.diff = unifiedDiff(file, beforeContent, cand)
    patch.patchedCode = cand
    patch.status = 'verifying'
    await patch.save()
    emitR('verifying', { message: `Attempt ${n}: ${strategy === 'rule' ? `rule ${ruleId}` : 'LLM patch'} generated, verifying in sandbox`, diff: patch.diff })

    const verification = await Verification.create({ patch: patch._id, attempt: n })
    patch.verification = verification._id
    await patch.save()
    const result = await verifyCandidate({
      project, finding, file, beforeContent, candidateContent: cand, originalRoot, beforeRoot,
      onStep: (step, st) => emitProject(pid, 'verify:step', { patchId: String(patch._id), findingId: String(finding._id), verificationId: String(verification._id), attempt: n, step, ...st, log: undefined }),
    })
    Object.assign(verification, result.steps, { passed: result.passed, sandboxMode: result.sandboxMode, harness: result.harness, logs: result.logs })
    await verification.save()
    patch.history.push({ n, strategy, ruleId, diff: patch.diff, passed: result.passed, failedStep: result.failedStep, log: result.feedback || 'all checks passed', description, steps: Object.fromEntries(Object.entries(result.steps).map(([k, v]) => [k, v.status])) })
    await patch.save()
    emitR(result.passed ? 'verified' : 'attempt-failed', { message: result.passed ? `Attempt ${n} passed all verification checks` : `Attempt ${n} failed at ${result.failedStep}`, passed: result.passed })
    if (result.passed) {
      passedResult = result
      break
    }
    feedback = result.feedback
  }
  return { passedResult, lastCandidate }
}
