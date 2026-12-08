/**
 * Job processors: scan (Module 1) and repair -> verify -> retry -> explain (Modules 2-4).
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { Project, Scan, Finding, Patch, Verification, Explanation } from '../models/index.js'
import { emitProject } from '../socket.js'
import { logger } from '../utils/logger.js'
import { config } from '../config.js'
import { analyzeDirectory } from './scanner/index.js'
import { securityScore, severitySummary } from './scanner/score.js'
import { originalDir, patchedDir, loadManifest, walk, SOURCE_EXT, copyDir } from './storage.js'
import { applyRuleFix } from './repair/rules.js'
import { llmRepair } from './repair/llmRepair.js'
import { unifiedDiff } from './repair/diff.js'
import { isAvailable as llmAvailable, chat, extractJson } from './llm/client.js'
import { verifyCandidate, invalidateBaseline } from './verifier/index.js'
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

    const manifest = await loadManifest(originalDir(pid))
    const result = await analyzeDirectory(originalDir(pid), { manifest, onProgress: progress })
    let findings = result.findings

    if (config.llm.reviewFindings && findings.length && (await llmAvailable())) {
      progress({ stage: 'llm-review', percent: 90, message: 'LLM second-pass review of findings' })
      findings = await llmReview(findings).catch(() => findings)
    }

    // a new scan starts a new repair session: findings refer to the original code, so patches restart from it
    await copyDir(originalDir(pid), patchedDir(pid))
    invalidateBaseline(pid)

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
async function projectCode(pid) {
  const parts = []
  for (const f of await walk(patchedDir(pid))) if (SOURCE_EXT.has(path.extname(f).toLowerCase())) parts.push(await fs.readFile(path.join(patchedDir(pid), f), 'utf8'))
  return parts.join('\n')
}

export async function processRepair({ data }) {
  const finding = await Finding.findById(data.findingId)
  if (!finding) return
  const project = await Project.findById(finding.project)
  const pid = String(project._id)
  let patch = await Patch.findById(data.patchId)
  const emitR = (stage, extra = {}) =>
    emitProject(pid, 'repair:progress', { findingId: String(finding._id), patchId: String(patch._id), stage, status: patch.status, attempt: patch.attempts, strategy: patch.strategy, ...extra })
  const file = finding.file
  const maxAttempts = config.repair.maxAttempts

  try {
    project.status = 'repairing'
    await project.save()
    patch.status = 'generating'
    patch.history = []
    patch.attempts = 0
    await patch.save()
    emitR('start', { message: `Repairing ${finding.cwe} at ${file}:${finding.line}` })

    const beforeContent = await fs.readFile(path.join(patchedDir(pid), file), 'utf8')
    patch.originalCode = beforeContent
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
      const rule = data.forceLlm ? null : applyRuleFix(finding, beforeContent, await projectCode(pid), skipRules)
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
        project, finding, file, beforeContent, candidateContent: cand,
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
      if (strategy === 'llm') previousRegion = previousRegion || null
    }

    if (passedResult) {
      await fs.writeFile(path.join(patchedDir(pid), file), lastCandidate.cand)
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
