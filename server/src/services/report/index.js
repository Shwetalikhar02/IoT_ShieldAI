/** Module 4b - downloadable project report (Markdown + PDF). */
import PDFDocument from 'pdfkit'
import { Finding, Patch, Verification, Explanation, Scan } from '../../models/index.js'
import { securityScore, severitySummary } from '../scanner/score.js'

export async function collectReport(project) {
  const scan = project.lastScan ? await Scan.findById(project.lastScan) : null
  const findings = scan ? await Finding.find({ scan: scan._id }).sort({ rank: 1 }) : []
  const patches = await Patch.find({ finding: { $in: findings.map((f) => f._id) } })
  const verifs = await Verification.find({ _id: { $in: patches.map((p) => p.verification).filter(Boolean) } })
  const expls = await Explanation.find({ patch: { $in: patches.map((p) => p._id) } })
  const byId = (arr) => new Map(arr.map((x) => [String(x._id), x]))
  const vMap = byId(verifs)
  const eMap = new Map(expls.map((e) => [String(e.patch), e]))
  const pMap = new Map(patches.map((p) => [String(p.finding), p]))
  const open = findings.filter((f) => !['fixed', 'false_positive'].includes(f.status))
  return {
    project,
    scan,
    findings: findings.map((f) => {
      const p = pMap.get(String(f._id))
      return { f, p, v: p?.verification ? vMap.get(String(p.verification)) : null, e: p ? eMap.get(String(p._id)) : null }
    }),
    scoreBefore: scan?.scoreBefore ?? securityScore(findings),
    scoreAfter: securityScore(open),
    before: severitySummary(findings),
    after: severitySummary(open),
  }
}

const STEP_NAMES = { compile: 'Compile', sanitizer: 'ASan/UBSan', staticRescan: 'Static re-scan', functional: 'Functional equivalence', performance: 'Performance' }
const icon = (s) => ({ pass: 'PASS', fail: 'FAIL', warn: 'WARN', skipped: 'SKIP' }[s] || '-')

export function toMarkdown(r) {
  const L = []
  L.push(`# IoT ShieldAI Security Report: ${r.project.name}`, '')
  L.push(`Generated ${new Date().toISOString()}  `, `Firmware version: ${r.project.firmwareVersion}  `, `Files: ${r.project.files.length}, LOC: ${r.project.loc}`, '')
  L.push('## Security score', '', `| | Before | After |`, `|---|---|---|`, `| Score (0-100) | **${r.scoreBefore}** | **${r.scoreAfter}** |`)
  for (const s of ['critical', 'high', 'medium', 'low']) L.push(`| ${s} | ${r.before[s]} | ${r.after[s]} |`)
  L.push(`| total | ${r.before.total} | ${r.after.total} |`, '')
  if (r.scan) L.push(`Tools: ${r.scan.tools.map((t) => `${t.name}${t.available ? '' : ' (not installed)'}`).join(', ')}`, '')
  L.push('## Findings', '', '| # | Severity | CWE | Location | Tools | Status | Fix |', '|---|---|---|---|---|---|---|')
  for (const { f, p } of r.findings) L.push(`| ${f.rank} | ${f.severity} | ${f.cwe || ''} | \`${f.file}:${f.line}\` | ${f.tools.join(', ')} | ${f.status} | ${p ? `${p.strategy} (${p.status})` : '-'} |`)
  L.push('')
  for (const { f, p, v, e } of r.findings.filter((x) => x.p)) {
    L.push(`### #${f.rank} ${f.title}`, '', `**Location:** \`${f.file}:${f.line}\`${f.function ? ` in \`${f.function}()\`` : ''}  `, `**Strategy:** ${p.strategy}${p.ruleId ? ` (${p.ruleId})` : ''}, attempts: ${p.attempts}, status: **${p.status}**`, '')
    if (v) {
      L.push('| Check | Result | Details |', '|---|---|---|')
      for (const s of Object.keys(STEP_NAMES)) L.push(`| ${STEP_NAMES[s]} | ${icon(v[s]?.status)} | ${(v[s]?.summary || '').replace(/\|/g, '\\|').replace(/\n/g, ' ')} |`)
      L.push('')
    }
    if (e) L.push(`**What is the bug?** ${e.summary}`, '', `**How it can be exploited:** ${e.exploitScenario}`, '', `**Why the fix works:** ${e.whyItWorks}`, '', `**Risk reduced:** ${e.riskReduced}`, '')
    if (p.diff) L.push('```diff', p.diff.trim(), '```', '')
  }
  return L.join('\n')
}

export function toPdf(r) {
  const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: `IoT ShieldAI report - ${r.project.name}` } })
  const C = { ink: '#0f172a', mute: '#475569', accent: '#0e7490', crit: '#b91c1c', high: '#c2410c', med: '#a16207', low: '#4d7c0f', pass: '#15803d', fail: '#b91c1c' }
  const sevColor = { critical: C.crit, high: C.high, medium: C.med, low: C.low }
  const h = (t, size = 14) => doc.moveDown(0.6).fillColor(C.ink).font('Helvetica-Bold').fontSize(size).text(t).moveDown(0.3)
  const p = (t, opts = {}) => doc.fillColor(opts.color || C.ink).font(opts.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(opts.size || 10).text(t, opts)

  doc.rect(0, 0, doc.page.width, 90).fill('#0b1220')
  doc.fillColor('#22d3ee').font('Helvetica-Bold').fontSize(22).text('IoT ShieldAI', 48, 26)
  doc.fillColor('#e2e8f0').font('Helvetica').fontSize(11).text(`Automated Vulnerability Repair Report - ${r.project.name}`, 48, 56)
  doc.moveDown(2).fillColor(C.ink)
  doc.y = 110
  p(`Generated: ${new Date().toLocaleString()}    Firmware version: ${r.project.firmwareVersion}    Files: ${r.project.files.length}    LOC: ${r.project.loc}`, { color: C.mute, size: 9 })

  h('Security score')
  const y0 = doc.y
  doc.font('Helvetica-Bold').fontSize(34).fillColor(C.crit).text(String(r.scoreBefore), 60, y0)
  doc.font('Helvetica').fontSize(9).fillColor(C.mute).text('before', 64, y0 + 40)
  doc.font('Helvetica-Bold').fontSize(24).fillColor(C.mute).text('->', 140, y0 + 6)
  doc.font('Helvetica-Bold').fontSize(34).fillColor(C.pass).text(String(r.scoreAfter), 200, y0)
  doc.font('Helvetica').fontSize(9).fillColor(C.mute).text('after', 204, y0 + 40)
  let x = 300
  for (const s of ['critical', 'high', 'medium', 'low']) {
    doc.font('Helvetica-Bold').fontSize(16).fillColor(sevColor[s]).text(`${r.before[s]} -> ${r.after[s]}`, x, y0 + 4, { width: 60 })
    doc.font('Helvetica').fontSize(8).fillColor(C.mute).text(s, x, y0 + 26)
    x += 62
  }
  doc.x = 48
  doc.y = y0 + 64

  h('Findings')
  for (const { f, p: pt } of r.findings) {
    if (doc.y > 760) doc.addPage()
    doc.font('Helvetica-Bold').fontSize(9).fillColor(sevColor[f.severity]).text(`${String(f.rank).padStart(2)}  ${f.severity.toUpperCase()}`, 48, doc.y, { continued: true, width: 500 })
    doc.fillColor(C.ink).font('Helvetica').text(`  ${f.cwe || ''}  ${f.file}:${f.line}  [${f.tools.join(', ')}]  - ${f.status}${pt ? ` (${pt.strategy})` : ''}`)
  }

  for (const { f, p: pt, v, e } of r.findings.filter((z) => z.p)) {
    doc.addPage()
    h(`#${f.rank} ${f.title}`, 13)
    p(`${f.file}:${f.line}${f.function ? ` in ${f.function}()` : ''}  |  strategy: ${pt.strategy}${pt.ruleId ? ` (${pt.ruleId})` : ''}  |  attempts: ${pt.attempts}  |  ${pt.status}`, { color: C.mute, size: 9 })
    if (v) {
      h('Verification', 11)
      for (const s of Object.keys(STEP_NAMES)) {
        const st = v[s]?.status
        doc.font('Helvetica-Bold').fontSize(9).fillColor(st === 'pass' ? C.pass : st === 'fail' ? C.fail : C.mute).text(`${icon(st).padEnd(5)} ${STEP_NAMES[s]}`, { continued: true })
        doc.font('Helvetica').fillColor(C.ink).text(`  ${(v[s]?.summary || '').slice(0, 400)}`)
      }
    }
    if (e) {
      h('Explanation', 11)
      for (const [k, t] of [['What is the bug', e.summary], ['Exploit scenario', e.exploitScenario], ['Why the fix works', e.whyItWorks], ['Risk reduced', e.riskReduced]]) {
        p(`${k}: `, { bold: true, size: 9, continued: true })
        p(t || '', { size: 9 })
        doc.moveDown(0.2)
      }
    }
    if (pt.diff) {
      h('Patch', 11)
      const lines = pt.diff.split('\n').slice(2, 60)
      for (const l of lines) {
        doc.font('Courier').fontSize(7.5).fillColor(l.startsWith('+') ? C.pass : l.startsWith('-') ? C.fail : l.startsWith('@') ? C.accent : C.mute).text(l || ' ', { lineBreak: true })
      }
    }
  }
  doc.end()
  return doc
}
