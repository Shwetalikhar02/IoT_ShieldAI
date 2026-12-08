import { useParams, Link } from 'react-router-dom'
import { Wand2, Bot, FlaskConical, MessageSquareText, History, Wrench } from 'lucide-react'
import { useApi } from '../../hooks/useApi'
import { DiffView, CodeViewer } from '../../components/CodeViewer'
import { VerificationChecklist } from '../../components/VerificationChecklist'
import { Empty, Spinner, StatusBadge, StepIcon } from '../../components/ui'
import { useProject } from './ProjectContext'
import { SideList } from './PatchList'

export default function RepairTab() {
  const { findingId } = useParams()
  const { id, findings, live, repair, busy, canWrite, fixAll, lastScan } = useProject()
  const sel = findings.find((f) => f._id === findingId) || findings.find((f) => f.patch) || findings[0]
  const patchId = sel?.patch?._id
  const lv = patchId ? live[patchId] : null
  const { data: pd } = useApi(patchId ? `/api/patches/${patchId}` : null, [lv?.stage, sel?.status])
  const { data: vd } = useApi(patchId ? `/api/patches/${patchId}/verification` : null, [lv?.stage, sel?.status])
  const { data: file } = useApi(sel && !patchId ? `/api/projects/${id}/file?path=${encodeURIComponent(sel.file)}&version=patched` : null)

  if (!lastScan) return <Empty icon={Wrench} title="Scan first">Repairs are generated for findings of the latest scan.</Empty>
  const items = findings.map((f) => ({ key: f._id, ...f, extra: f.patch ? `${f.patch.strategy}${f.patch.attempts ? `, ${f.patch.attempts} attempt(s)` : ''}` : '' }))
  const patch = pd?.patch
  const running = sel?.status === 'fixing'
  const steps = running && lv?.steps && Object.keys(lv.steps).length ? lv.steps : vd?.verification || {}
  const canFix = canWrite && sel && ['open', 'manual_review'].includes(sel.status)

  return (
    <div className="flex h-full min-h-[640px]">
      <SideList items={items} active={sel?._id} to={(x) => `/projects/${id}/repair/${x._id}`} empty="No findings" />
      {!sel ? <div className="flex-1"><Empty title="Select a finding" /></div> : (
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex flex-wrap items-center gap-3 border-b border-slate-800 px-5 py-3">
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium text-slate-100">{sel.title}</div>
              <div className="mono text-xs text-slate-500">{sel.file}:{sel.line}{sel.function ? ` · ${sel.function}()` : ''} · {sel.cwe}</div>
            </div>
            {patch && <StatusBadge status={running ? (lv?.status || patch.status) : patch.status} />}
            {patch?.strategy && patch.strategy !== 'none' && <span className="chip bg-slate-800 text-slate-300">{patch.strategy === 'rule' ? <Wrench className="h-3 w-3" /> : <Bot className="h-3 w-3" />}{patch.strategy}{patch.ruleId ? ` · ${patch.ruleId}` : ''}</span>}
            {canFix && <button className="btn-primary" onClick={() => repair(sel._id)} disabled={busy === `repair:${sel._id}`}>{busy === `repair:${sel._id}` ? <Spinner /> : <Wand2 className="h-4 w-4" />}{sel.status === 'manual_review' ? 'Retry fix' : 'Generate fix'}</button>}
            {canWrite && sel.status === 'manual_review' && <button className="btn-secondary" onClick={() => repair(sel._id, true)}><Bot className="h-4 w-4" />Retry with LLM</button>}
            {canWrite && <button className="btn-secondary" onClick={fixAll}>Fix all</button>}
          </div>
          {running && (
            <div className="flex items-center gap-2 border-b border-cyan-900/50 bg-cyan-950/30 px-5 py-2 text-sm text-cyan-200"><Spinner />{lv?.message || 'Queued for repair...'}</div>
          )}
          <div className="grid min-h-0 flex-1 grid-rows-[1fr_auto]">
            <div className="min-h-[340px]">
              {patch?.patchedCode ? (
                <div className="flex h-full flex-col">
                  <div className="grid grid-cols-2 border-b border-slate-800 text-xs text-slate-500"><div className="px-4 py-1.5">Before (vulnerable)</div><div className="px-4 py-1.5">After (patched)</div></div>
                  <div className="min-h-0 flex-1"><DiffView path={sel.file} modelKey={`${patch._id}-${patch.attempts}`} original={patch.originalCode} modified={patch.patchedCode} /></div>
                </div>
              ) : (
                <CodeViewer path={`cur/${sel.file}`} value={file?.content ?? patch?.originalCode} highlight={[sel.line]} focusLine={sel.line} />
              )}
            </div>
            <div className="grid gap-4 border-t border-slate-800 p-4 xl:grid-cols-2">
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Verification {lv?.attempt || patch?.attempts ? `· attempt ${lv?.attempt || patch.attempts}` : ''}</div>
                  {patchId && <Link to={`/projects/${id}/verify/${patchId}`} className="flex items-center gap-1 text-xs text-cyan-400 hover:underline"><FlaskConical className="h-3.5 w-3.5" />details & logs</Link>}
                </div>
                {patchId ? <VerificationChecklist steps={steps} compact /> : <div className="text-sm text-slate-500">Generate a fix to run the 5-step verification.</div>}
              </div>
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <div className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-slate-500"><History className="h-3.5 w-3.5" />Attempts</div>
                  {patch?.status === 'verified' && <Link to={`/projects/${id}/explain/${patchId}`} className="flex items-center gap-1 text-xs text-cyan-400 hover:underline"><MessageSquareText className="h-3.5 w-3.5" />explanation</Link>}
                </div>
                {!patch?.history?.length ? <div className="text-sm text-slate-500">{running ? 'Working...' : 'No attempts yet.'}</div> : (
                  <ol className="space-y-2">
                    {patch.history.map((h) => (
                      <li key={h.n} className="rounded-lg border border-slate-800 px-3 py-2 text-sm">
                        <div className="flex items-center gap-2">
                          <StepIcon status={h.passed ? 'pass' : 'fail'} className="h-4 w-4" />
                          <span className="text-slate-200">#{h.n} {h.strategy}{h.ruleId ? ` (${h.ruleId})` : ''}</span>
                          <span className="ml-auto text-xs text-slate-500">{h.passed ? 'all checks passed' : `failed: ${h.failedStep}`}</span>
                        </div>
                        {h.description && <div className="mt-1 text-xs text-slate-400">{h.description}</div>}
                        {!h.passed && h.log && <pre className="mono mt-1 max-h-28 overflow-auto whitespace-pre-wrap text-[11px] text-red-300/80">{h.log.slice(0, 700)}</pre>}
                      </li>
                    ))}
                  </ol>
                )}
                {patch?.status === 'needs_manual_review' && <div className="mt-2 rounded-lg border border-amber-800/60 bg-amber-950/30 p-3 text-xs text-amber-200">No candidate passed every check within the attempt budget. The vulnerable code is unchanged; review the last attempt above{canWrite ? ' or retry with the LLM' : ''}.</div>}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
