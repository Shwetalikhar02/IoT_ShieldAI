import { useParams } from 'react-router-dom'
import { FlaskConical, Server, Boxes } from 'lucide-react'
import { useApi } from '../../hooks/useApi'
import { VerificationChecklist } from '../../components/VerificationChecklist'
import { Empty, StepIcon, StatusBadge } from '../../components/ui'
import { STEPS } from '../../lib/format'
import { useProject } from './ProjectContext'
import { SideList } from './PatchList'

export default function VerifyTab() {
  const { patchId } = useParams()
  const { id, findings, live } = useProject()
  const withPatch = findings.filter((f) => f.patch)
  const sel = withPatch.find((f) => f.patch._id === patchId) || withPatch.find((f) => f.status === 'fixing') || withPatch[0]
  const pid = sel?.patch?._id
  const lv = pid ? live[pid] : null
  const { data } = useApi(pid ? `/api/patches/${pid}/verification` : null, [lv?.stage, sel?.status])
  if (!withPatch.length) return <Empty icon={FlaskConical} title="No patches yet">Generate a fix from the Findings or Repair tab. Every candidate patch is compiled, run under AddressSanitizer + UBSan, re-scanned, compared against the original and timed.</Empty>
  const running = sel.status === 'fixing'
  const steps = running && lv?.steps && Object.keys(lv.steps).length ? lv.steps : data?.verification || {}
  const v = data?.verification
  const items = withPatch.map((f) => ({ key: f.patch._id, ...f, status: f.patch.status, extra: `${f.patch.strategy}, ${f.patch.attempts || 0} attempt(s)` }))
  const done = STEPS.filter((s) => ['pass', 'warn'].includes(steps[s]?.status)).length

  return (
    <div className="flex h-full min-h-[600px]">
      <SideList items={items} active={pid} to={(x) => `/projects/${id}/verify/${x.key}`} />
      <div className="min-w-0 flex-1 overflow-y-auto p-6">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-semibold text-slate-100">{sel.title}</h2>
            <div className="mono text-xs text-slate-500">{sel.file}:{sel.line} · patch {pid.slice(-6)} · attempt {lv?.attempt || v?.attempt || '-'}</div>
          </div>
          <StatusBadge status={running ? lv?.status || 'verifying' : sel.patch.status} />
          <div className="text-right"><div className="text-2xl font-semibold tabular-nums text-slate-100">{done}/5</div><div className="text-[10px] uppercase text-slate-500">checks green</div></div>
        </div>
        <div className="mb-4 flex flex-wrap gap-2 text-xs">
          <span className="chip bg-slate-800 text-slate-300"><Server className="h-3 w-3" />sandbox: {v?.sandboxMode || '...'}</span>
          <span className="chip bg-slate-800 text-slate-300"><Boxes className="h-3 w-3" />harness: {v?.harness || '...'}</span>
          {running && <span className="chip bg-cyan-500/15 text-cyan-300">live</span>}
        </div>
        <VerificationChecklist steps={steps} />
        {data?.history?.length > 1 && (
          <div className="mt-6">
            <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Attempt history (failed attempts are fed back to the LLM)</div>
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-slate-500"><tr><th className="py-1">Attempt</th>{STEPS.map((s) => <th key={s} className="capitalize">{s.replace('staticRescan', 'rescan')}</th>)}<th>Result</th></tr></thead>
              <tbody>
                {data.history.map((h) => (
                  <tr key={h._id} className="border-t border-slate-800">
                    <td className="py-1.5 text-slate-300">#{h.attempt}</td>
                    {STEPS.map((s) => <td key={s}><StepIcon status={h[s]?.status} className="h-4 w-4" /></td>)}
                    <td className={h.passed ? 'text-emerald-400' : 'text-red-400'}>{h.passed ? 'passed' : 'failed'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
