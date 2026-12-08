/** Security score 0-100, weighted by severity of the open findings. */
const WEIGHTS = { critical: 10, high: 6, medium: 3, low: 1 }
const K = 40
export function securityScore(findings) {
  const penalty = findings.reduce((s, f) => s + (WEIGHTS[f.severity] || 0), 0)
  return Math.round((100 * K) / (K + penalty))
}
export function severitySummary(findings) {
  const s = { critical: 0, high: 0, medium: 0, low: 0 }
  for (const f of findings) s[f.severity] = (s[f.severity] || 0) + 1
  return { ...s, total: findings.length }
}
