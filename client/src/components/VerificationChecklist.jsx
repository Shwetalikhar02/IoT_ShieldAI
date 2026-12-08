import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { STEPS, STEP_LABELS } from '../lib/format'
import { StepIcon } from './ui'

/**
 * Live 5-step checklist. `steps` = { compile: {status, summary, log, durationMs}, ... }
 */
export function VerificationChecklist({ steps = {}, compact = false }) {
  const [open, setOpen] = useState(null)
  return (
    <ol className="space-y-2">
      {STEPS.map((k, i) => {
        const s = steps[k] || { status: 'pending' }
        const tone = { pass: 'border-emerald-800/60 bg-emerald-950/20', fail: 'border-red-800/60 bg-red-950/20', warn: 'border-amber-800/60 bg-amber-950/20', running: 'border-cyan-700/60 bg-cyan-950/20' }[s.status] || 'border-slate-800 bg-ink-950/40'
        return (
          <li key={k} className={`rounded-lg border ${tone} transition-colors`}>
            <button type="button" onClick={() => setOpen(open === k ? null : k)} className="flex w-full items-start gap-3 px-3 py-2.5 text-left" disabled={!s.log && !s.summary}>
              <StepIcon status={s.status} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-slate-100">{i + 1}. {STEP_LABELS[k].name}</span>
                  <span className="text-xs text-slate-500">{STEP_LABELS[k].desc}</span>
                  {s.durationMs != null && <span className="ml-auto text-[11px] tabular-nums text-slate-500">{(s.durationMs / 1000).toFixed(1)}s</span>}
                </div>
                {!compact && s.summary && <div className="mt-0.5 text-xs leading-relaxed text-slate-400">{s.summary}</div>}
              </div>
              {s.log && <ChevronDown className={`mt-0.5 h-4 w-4 shrink-0 text-slate-500 transition ${open === k ? 'rotate-180' : ''}`} />}
            </button>
            {open === k && s.log && <pre className="mono mx-3 mb-3 max-h-80 overflow-auto whitespace-pre-wrap rounded-md border border-slate-800 bg-ink-950 p-3 text-[11px] leading-relaxed text-slate-300">{s.log}</pre>}
          </li>
        )
      })}
    </ol>
  )
}
