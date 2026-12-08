export const SEVERITIES = ['critical', 'high', 'medium', 'low']
export const SEV_STYLE = {
  critical: 'bg-red-500/15 text-red-300 ring-1 ring-red-500/30',
  high: 'bg-orange-500/15 text-orange-300 ring-1 ring-orange-500/30',
  medium: 'bg-amber-500/15 text-amber-200 ring-1 ring-amber-500/30',
  low: 'bg-lime-500/10 text-lime-300 ring-1 ring-lime-500/25',
}
export const SEV_COLOR = { critical: '#ef4444', high: '#f97316', medium: '#eab308', low: '#84cc16' }

export const STATUS_STYLE = {
  open: 'bg-slate-700/40 text-slate-300',
  fixing: 'bg-cyan-500/15 text-cyan-300',
  fixed: 'bg-emerald-500/15 text-emerald-300',
  manual_review: 'bg-amber-500/15 text-amber-300',
  false_positive: 'bg-slate-700/30 text-slate-500 line-through',
  queued: 'bg-slate-700/40 text-slate-300',
  generating: 'bg-violet-500/15 text-violet-300',
  verifying: 'bg-cyan-500/15 text-cyan-300',
  verified: 'bg-emerald-500/15 text-emerald-300',
  failed: 'bg-red-500/15 text-red-300',
  needs_manual_review: 'bg-amber-500/15 text-amber-300',
  created: 'bg-slate-700/40 text-slate-300',
  scanning: 'bg-cyan-500/15 text-cyan-300',
  scanned: 'bg-sky-500/15 text-sky-300',
  repairing: 'bg-violet-500/15 text-violet-300',
  repaired: 'bg-emerald-500/15 text-emerald-300',
  error: 'bg-red-500/15 text-red-300',
}
export const label = (s) => String(s || '').replace(/_/g, ' ')
export const timeAgo = (d) => {
  if (!d) return ''
  const s = Math.round((Date.now() - new Date(d).getTime()) / 1000)
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.round(s / 60)}m ago`
  if (s < 86400) return `${Math.round(s / 3600)}h ago`
  return new Date(d).toLocaleDateString()
}
export const scoreColor = (s) => (s == null ? '#64748b' : s >= 80 ? '#10b981' : s >= 60 ? '#eab308' : s >= 40 ? '#f97316' : '#ef4444')
export const STEP_LABELS = {
  compile: { name: 'Compile', desc: 'gcc -Wall -Wextra with project flags' },
  sanitizer: { name: 'Sanitizers', desc: 'ASan + UBSan on valid & exploit inputs' },
  staticRescan: { name: 'Static re-scan', desc: 'finding gone, nothing new' },
  functional: { name: 'Functional equivalence', desc: 'same stdout & exit codes' },
  performance: { name: 'Performance', desc: 'binary size & run time vs original' },
}
export const STEPS = Object.keys(STEP_LABELS)

/** Charts: severity is ordinal -> one-hue ramp, brightest = most severe on the dark surface. */
export const SEV_RAMP = { low: '#9a3412', medium: '#ea580c', high: '#fb923c', critical: '#fed7aa' }
export const CHART = { surface: '#0b1220', grid: '#1e293b', axis: '#64748b', text: '#cbd5e1', before: '#64748b', after: '#338ced' }
