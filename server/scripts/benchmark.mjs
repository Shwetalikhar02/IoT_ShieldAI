/**
 * Offline benchmark: scan -> rule repair -> 5-step verification for every C file in
 * datasets/demo_firmware (no database needed). Usage: npm run benchmark [-- dir]
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

process.env.STORAGE_DIR = await fs.mkdtemp(path.join(os.tmpdir(), 'shield-bench-'))
const { analyzeDirectory } = await import('../src/services/scanner/index.js')
const { applyRuleFix } = await import('../src/services/repair/rules.js')
const { verifyCandidate } = await import('../src/services/verifier/index.js')
const { originalDir, patchedDir, copyDir } = await import('../src/services/storage.js')

const here = path.dirname(fileURLToPath(import.meta.url))
const dir = path.resolve(process.argv[2] || path.join(here, '../../datasets/demo_firmware'))
const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.c')).sort()
const rows = []
for (const file of files) {
  const pid = `bench-${path.basename(file, '.c')}`
  const src = await fs.mkdtemp(path.join(os.tmpdir(), 'shield-src-'))
  await fs.copyFile(path.join(dir, file), path.join(src, file))
  await copyDir(src, originalDir(pid))
  await copyDir(src, patchedDir(pid))
  const t0 = Date.now()
  const { findings } = await analyzeDirectory(originalDir(pid))
  let fixed = 0
  let reproduced = 0
  const fails = []
  for (const f of findings) {
    const before = await fs.readFile(path.join(patchedDir(pid), f.file), 'utf8')
    const fix = applyRuleFix(f, before)
    if (!fix) {
      fails.push(`${f.cwe}: no rule`)
      continue
    }
    const v = await verifyCandidate({ project: { _id: pid }, finding: f, file: f.file, beforeContent: before, candidateContent: fix.content })
    if (v.steps.sanitizer.metrics?.reproduced) reproduced++
    if (v.passed) {
      fixed++
      await fs.writeFile(path.join(patchedDir(pid), f.file), fix.content)
    } else fails.push(`${f.cwe}: ${fix.ruleId} failed ${v.failedStep}`)
  }
  rows.push({ file, findings: findings.length, cwes: [...new Set(findings.map((f) => f.cwe))].join(' '), fixed, reproduced, secs: ((Date.now() - t0) / 1000).toFixed(1), notes: fails.join('; ') })
}
console.log('\n| Sample | Findings | CWEs | Verified fixes (rules only) | Exploit reproduced by ASan | Time | Notes |')
console.log('|---|---|---|---|---|---|---|')
for (const r of rows) console.log(`| \`${r.file}\` | ${r.findings} | ${r.cwes} | ${r.fixed}/${r.findings} | ${r.reproduced} | ${r.secs}s | ${r.notes || '-'} |`)
const tot = rows.reduce((a, r) => ({ f: a.f + r.findings, x: a.x + r.fixed }), { f: 0, x: 0 })
console.log(`\nTotal: ${tot.x}/${tot.f} findings repaired and verified without an LLM.`)
await fs.rm(process.env.STORAGE_DIR, { recursive: true, force: true })
