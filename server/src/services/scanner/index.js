/**
 * Module 1 - Vulnerability analysis orchestrator.
 * Runs cppcheck, flawfinder, clang-tidy and the custom rule set, normalises
 * everything into one Finding shape, de-duplicates and ranks by severity.
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { runRules } from './rules.js'
import { runCppcheck, runFlawfinder, runClangTidy } from './tools.js'
import { SEVERITY_ORDER, maxSeverity, cweFamily, cweTitle } from './cwe.js'
import { walk, SOURCE_EXT } from '../storage.js'
import { findFunctions, functionAtLine } from '../../utils/cparse.js'

const TOOL_PRIORITY = { 'shield-rules': 4, cppcheck: 3, 'clang-tidy': 2, flawfinder: 1 }

export async function buildContext(dir, manifest) {
  const all = await walk(dir)
  const sources = all.filter((f) => SOURCE_EXT.has(path.extname(f).toLowerCase()))
  const headerDirs = [...new Set(sources.filter((f) => /\.(h|hh|hpp|hxx)$/i.test(f)).map((f) => path.dirname(f)))]
  const includes = manifest?.build?.includes?.length ? manifest.build.includes : headerDirs
  const flags = manifest?.build?.flags || []
  return { sources, includes, flags }
}

/** Merge findings that point at the same file/line/weakness family. */
export function dedupe(findings) {
  const groups = new Map()
  for (const f of findings) {
    const key = `${f.file}|${f.line}|${cweFamily(f.cwe)}`
    const g = groups.get(key)
    if (!g) {
      groups.set(key, { ...f, tools: [f.tool], ruleIds: [f.ruleId] })
      continue
    }
    if (!g.tools.includes(f.tool)) g.tools.push(f.tool)
    g.ruleIds.push(f.ruleId)
    g.severity = maxSeverity(g.severity, f.severity)
    if ((TOOL_PRIORITY[f.tool] || 0) > (TOOL_PRIORITY[g.tool] || 0)) {
      Object.assign(g, { tool: f.tool, ruleId: f.ruleId, title: f.title, description: f.description, cwe: f.cwe || g.cwe })
    }
    if (!g.cwe && f.cwe) g.cwe = f.cwe
  }
  // second pass: lifetime bugs are often reported at the free() by one tool and at the use by another
  const merged = []
  for (const g of groups.values()) {
    const fam = cweFamily(g.cwe)
    const near = ['uaf', 'null', 'leak'].includes(fam) &&
      merged.find((o) => o.file === g.file && cweFamily(o.cwe) === fam && Math.abs(o.line - g.line) <= 4)
    if (!near) {
      merged.push(g)
      continue
    }
    const keep = (TOOL_PRIORITY[g.tool] || 0) > (TOOL_PRIORITY[near.tool] || 0) ? g : near
    const other = keep === g ? near : g
    keep.tools = [...new Set([...keep.tools, ...other.tools])]
    keep.ruleIds = [...keep.ruleIds, ...other.ruleIds]
    keep.severity = maxSeverity(keep.severity, other.severity)
    if (keep !== near) merged[merged.indexOf(near)] = keep
  }
  return merged
}

export function finalize(findings, fileContents) {
  const fnCache = new Map()
  return findings
    .map((f) => {
      const code = fileContents.get(f.file)
      const lines = code ? code.split('\n') : []
      if (!fnCache.has(f.file) && code) fnCache.set(f.file, findFunctions(code))
      return {
        ...f,
        snippet: f.snippet || lines[f.line - 1]?.trim() || '',
        function: f.function || functionAtLine(fnCache.get(f.file) || [], f.line)?.name,
        title: f.tool === 'shield-rules' ? f.title : `${cweTitle(f.cwe)}${f.title ? ` (${f.title})` : ''}`,
        confidence: Math.min(0.99, 0.55 + 0.15 * f.tools.length),
      }
    })
    .sort(
      (a, b) =>
        SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity] ||
        b.tools.length - a.tools.length ||
        a.file.localeCompare(b.file) ||
        a.line - b.line,
    )
    .map((f, i) => ({ ...f, rank: i + 1 }))
}

/**
 * Analyse a directory.
 * @param {string} dir
 * @param {{manifest?: object, onlyFiles?: string[], onProgress?: Function, tools?: string[]}} opts
 */
export async function analyzeDirectory(dir, opts = {}) {
  const { manifest, onlyFiles, onProgress = () => {} } = opts
  const enabled = new Set(opts.tools || ['shield-rules', 'cppcheck', 'flawfinder', 'clang-tidy'])
  const ctx = await buildContext(dir, manifest)
  const targets = onlyFiles?.length ? ctx.sources.filter((f) => onlyFiles.includes(f)) : ctx.sources
  const fileContents = new Map()
  for (const f of ctx.sources) fileContents.set(f, await fs.readFile(path.join(dir, f), 'utf8'))

  const toolRuns = []
  const raw = []
  const step = async (name, pct, fn) => {
    if (!enabled.has(name)) return
    onProgress({ stage: name, percent: pct, message: `Running ${name}...` })
    const t0 = Date.now()
    try {
      const r = await fn()
      const fs_ = r.findings.filter((f) => !onlyFiles?.length || onlyFiles.includes(f.file)).filter((f) => fileContents.has(f.file))
      raw.push(...fs_)
      toolRuns.push({ name, available: r.available, findings: fs_.length, durationMs: Date.now() - t0 })
      onProgress({ stage: name, percent: pct + 15, message: r.available ? `${name}: ${fs_.length} raw findings` : `${name}: not installed, skipped` })
    } catch (e) {
      toolRuns.push({ name, available: true, findings: 0, durationMs: Date.now() - t0, error: e.message })
    }
  }

  await step('shield-rules', 5, async () => ({
    available: true,
    findings: targets.filter((f) => /\.(c|h|cc|cpp|cxx|hpp|hh|ino)$/i.test(f)).flatMap((f) => runRules(f, fileContents.get(f))),
  }))
  await step('cppcheck', 20, () => runCppcheck(dir, ctx.includes))
  await step('flawfinder', 40, () => runFlawfinder(dir))
  await step('clang-tidy', 60, () => runClangTidy(dir, targets, ctx.includes, ctx.flags))

  // flawfinder reports every memcpy/memmove lexically; one whose length is sizeof(...) is bounded by construction
  const isLexicalNoise = (f) => f.tool === 'flawfinder' && /:mem(cpy|move)$/.test(f.ruleId) && /\bmem(cpy|move)\s*\([^;]*,\s*(sizeof\s*\(|\d+[uUlL]*\s*\))/.test(fileContents.get(f.file)?.split('\n')[f.line - 1] || '')
  const kept = raw.filter((f) => !isLexicalNoise(f))
  raw.length = 0
  raw.push(...kept)
  onProgress({ stage: 'normalize', percent: 85, message: `Normalising and de-duplicating ${raw.length} raw findings` })
  const findings = finalize(dedupe(raw), fileContents)
  return { findings, tools: toolRuns, rawCount: raw.length }
}
