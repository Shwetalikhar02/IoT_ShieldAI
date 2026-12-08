import { Loader2, AlertTriangle, CheckCircle2, XCircle, MinusCircle, CircleDashed, AlertCircle } from 'lucide-react'
import { SEV_STYLE, STATUS_STYLE, label, scoreColor } from '../lib/format'

export const SeverityBadge = ({ severity }) => <span className={`chip uppercase tracking-wide ${SEV_STYLE[severity] || ''}`}>{severity}</span>
export const StatusBadge = ({ status }) => <span className={`chip capitalize ${STATUS_STYLE[status] || 'bg-slate-800 text-slate-300'}`}>{label(status)}</span>

export const Spinner = ({ className = 'h-4 w-4' }) => <Loader2 className={`${className} animate-spin`} />

export function PageLoader({ text = 'Loading...' }) {
  return (
    <div className="flex h-64 items-center justify-center gap-2 text-slate-400">
      <Spinner /> {text}
    </div>
  )
}

export function ErrorBox({ error, className = '' }) {
  if (!error) return null
  return (
    <div className={`flex items-start gap-2 rounded-lg border border-red-900/60 bg-red-950/40 px-3 py-2 text-sm text-red-200 ${className}`}>
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> <span>{error.message || String(error)}</span>
    </div>
  )
}

export function Empty({ icon: Icon = CircleDashed, title, children, action }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
      <Icon className="h-9 w-9 text-slate-600" />
      <div className="font-medium text-slate-300">{title}</div>
      {children && <div className="max-w-md text-sm text-slate-500">{children}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}

export function StepIcon({ status, className = 'h-5 w-5' }) {
  if (status === 'pass') return <CheckCircle2 className={`${className} text-emerald-400`} />
  if (status === 'fail') return <XCircle className={`${className} text-red-400`} />
  if (status === 'warn') return <AlertCircle className={`${className} text-amber-400`} />
  if (status === 'running') return <Loader2 className={`${className} animate-spin text-cyan-400`} />
  if (status === 'skipped') return <MinusCircle className={`${className} text-slate-500`} />
  return <CircleDashed className={`${className} text-slate-600`} />
}

/** Circular score gauge 0-100. */
export function ScoreGauge({ score, size = 120, label: text = 'score' }) {
  const sw = size < 80 ? 6 : 9
  const r = size / 2 - sw
  const c = 2 * Math.PI * r
  const v = score == null ? 0 : Math.max(0, Math.min(100, score))
  return (
    <div className="relative" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} stroke="#1e293b" strokeWidth={sw} fill="none" />
        <circle cx={size / 2} cy={size / 2} r={r} stroke={scoreColor(score)} strokeWidth={sw} fill="none" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c - (v / 100) * c} style={{ transition: 'stroke-dashoffset 0.8s ease, stroke 0.8s' }} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <div className="font-bold leading-none tabular-nums" style={{ color: scoreColor(score), fontSize: Math.round(size * (v >= 100 ? 0.24 : 0.28)) }}>{score ?? '--'}</div>
        {text && size >= 64 && <div className="mt-0.5 text-[9px] uppercase tracking-wider text-slate-500">{text}</div>}
      </div>
    </div>
  )
}

export function ProgressBar({ value = 0, className = '', color = 'bg-cyan-400' }) {
  return (
    <div className={`h-1.5 w-full overflow-hidden rounded-full bg-slate-800 ${className}`}>
      <div className={`h-full rounded-full ${color} transition-all duration-500`} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  )
}

export function Stat({ label: l, value, sub, color }) {
  return (
    <div className="card px-4 py-3">
      <div className="text-xs uppercase tracking-wide text-slate-500">{l}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums" style={color ? { color } : undefined}>{value}</div>
      {sub && <div className="text-xs text-slate-500">{sub}</div>}
    </div>
  )
}
