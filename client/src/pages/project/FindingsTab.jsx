import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Bug, ScanSearch, Wand2, EyeOff, Eye, Search } from 'lucide-react'
import { api } from '../../api/client'
import { useApi } from '../../hooks/useApi'
import { CodeViewer } from '../../components/CodeViewer'
import { Empty, SeverityBadge, Spinner, StatusBadge } from '../../components/ui'
import { useToast } from '../../components/Toast'
import { SEVERITIES } from '../../lib/format'
import { useProject } from './ProjectContext'

const TOOL_SHORT = { 'shield-rules': 'rules', 'clang-tidy': 'tidy', flawfinder: 'ff', cppcheck: 'cpp' }

export default function FindingsTab() {
  const { id, findings, lastScan, canWrite, repair, busy, reloadAll, runScan, scanning } = useProject()
  const nav = useNavigate()
  const toast = useToast()
  const [f, setF] = useState({ severity: '', cwe: '', file: '', status: '', q: '' })
  const [selId, setSelId] = useState(null)
  const list = useMemo(() => findings.filter((x) =>
    (!f.severity || x.severity === f.severity) && (!f.cwe || x.cwe === f.cwe) && (!f.file || x.file === f.file) && (!f.status || x.status === f.status) &&
    (!f.q || `${x.title} ${x.description} ${x.snippet} ${x.function}`.toLowerCase().includes(f.q.toLowerCase()))), [findings, f])
  const sel = findings.find((x) => x._id === selId) || list[0]
  const { data: file } = useApi(sel ? `/api/projects/${id}/file?path=${encodeURIComponent(sel.file)}&version=original` : null)
  const opts = (k) => [...new Set(findings.map((x) => x[k]).filter(Boolean))].sort()

  if (!lastScan) {
    return <Empty icon={ScanSearch} title="No scan yet" action={canWrite && <button className="btn-primary" onClick={runScan} disabled={scanning}>{scanning ? <Spinner /> : <ScanSearch className="h-4 w-4" />} Run scan</button>}>Run the scanner to analyse every source file with cppcheck, flawfinder, clang-tidy and the IoT ShieldAI rule set.</Empty>
  }
  if (!findings.length) return <Empty icon={Bug} title="No findings">The latest scan did not report any vulnerability.</Empty>

  const triage = async (fid, status) => {
    try {
      await api.patch(`/api/findings/${fid}`, { status })
      reloadAll()
    } catch (e) {
      toast(e.message, 'error')
    }
  }
  const sel_ = (k) => (
    <select className="input w-auto py-1.5 text-xs" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })}>
      <option value="">All {k === 'cwe' ? 'CWEs' : `${k}s`}</option>
      {(k === 'severity' ? SEVERITIES : opts(k)).map((o) => <option key={o} value={o}>{o.replace('_', ' ')}</option>)}
    </select>
  )

  return (
    <div className="flex h-full min-h-[600px]">
      <div className="flex min-w-0 flex-1 flex-col border-r border-slate-800">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 px-4 py-2.5">
          {sel_('severity')}{sel_('cwe')}{sel_('file')}{sel_('status')}
          <div className="relative"><Search className="absolute left-2 top-2 h-3.5 w-3.5 text-slate-500" /><input className="input w-48 py-1.5 pl-7 text-xs" placeholder="Search" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} /></div>
          <span className="ml-auto text-xs text-slate-500">{list.length} of {findings.length} · tools: {lastScan.tools?.map((t) => t.name + (t.available ? '' : ' (n/a)')).join(', ')}</span>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-ink-900 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr><th className="px-4 py-2">#</th><th>Severity</th><th>CWE</th><th>Location</th><th>Issue</th><th>Tools</th><th>Status</th><th /></tr>
            </thead>
            <tbody>
              {list.map((x) => (
                <tr key={x._id} onClick={() => setSelId(x._id)} className={`cursor-pointer border-t border-slate-800/70 ${sel?._id === x._id ? 'bg-cyan-500/5' : 'hover:bg-slate-800/30'}`}>
                  <td className="px-4 py-2 text-slate-500">{x.rank}</td>
                  <td><SeverityBadge severity={x.severity} /></td>
                  <td className="mono whitespace-nowrap pr-3 text-xs text-slate-300">{x.cwe || '—'}</td>
                  <td className="mono whitespace-nowrap pr-3 text-xs text-slate-400">{x.file}:{x.line}</td>
                  <td className="max-w-[16rem] truncate pr-2 text-slate-200" title={x.title}>{x.title}</td>
                  <td className="whitespace-nowrap pr-2 text-xs text-slate-500" title={x.tools.join(', ')}>{x.tools.map((t) => TOOL_SHORT[t] || t).join(' · ')}</td>
                  <td><StatusBadge status={x.status} /></td>
                  <td className="pr-3 text-right">
                    {canWrite && ['open', 'manual_review'].includes(x.status) && (
                      <button className="btn-secondary px-2 py-1 text-xs" onClick={(e) => { e.stopPropagation(); repair(x._id).then(() => nav(`../repair/${x._id}`)) }} disabled={busy === `repair:${x._id}`}><Wand2 className="h-3.5 w-3.5" /> Fix</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {sel && (
        <div className="flex w-[40%] shrink-0 flex-col">
          <div className="space-y-2 border-b border-slate-800 p-4">
            <div className="flex items-center gap-2"><SeverityBadge severity={sel.severity} /><span className="mono text-xs text-slate-400">{sel.cwe}</span><StatusBadge status={sel.status} /><span className="ml-auto text-xs text-slate-500">confidence {Math.round(sel.confidence * 100)}%</span></div>
            <div className="font-medium text-slate-100">{sel.title}</div>
            <div className="text-sm text-slate-400">{sel.description}</div>
            <div className="mono text-xs text-slate-500">{sel.file}:{sel.line}{sel.function ? ` in ${sel.function}()` : ''} · rules: {(sel.ruleIds || [sel.ruleId]).join(', ')}</div>
            {sel.llmReview && <div className="text-xs text-violet-300">LLM review: {sel.llmReview}</div>}
            {canWrite && (
              <div className="flex gap-2 pt-1">
                {['open', 'manual_review'].includes(sel.status) && <button className="btn-primary py-1.5 text-xs" onClick={() => repair(sel._id).then(() => nav(`../repair/${sel._id}`))}><Wand2 className="h-3.5 w-3.5" /> Generate fix</button>}
                {sel.patch && <button className="btn-secondary py-1.5 text-xs" onClick={() => nav(`../repair/${sel._id}`)}>Open repair</button>}
                {sel.status === 'open' && <button className="btn-ghost py-1.5 text-xs" onClick={() => triage(sel._id, 'false_positive')}><EyeOff className="h-3.5 w-3.5" /> False positive</button>}
                {sel.status === 'false_positive' && <button className="btn-ghost py-1.5 text-xs" onClick={() => triage(sel._id, 'open')}><Eye className="h-3.5 w-3.5" /> Reopen</button>}
              </div>
            )}
          </div>
          <div className="min-h-0 flex-1"><CodeViewer path={`orig/${sel.file}`} value={file?.content} highlight={[sel.line]} focusLine={sel.line} /></div>
        </div>
      )}
    </div>
  )
}
