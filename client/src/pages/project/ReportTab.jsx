import { FileText, FileArchive, FileDown, FileCode2 } from 'lucide-react'
import { downloadUrl } from '../../api/client'
import { useApi } from '../../hooks/useApi'
import { Empty, ScoreGauge, SeverityBadge, StatusBadge, StepIcon } from '../../components/ui'
import { STEPS } from '../../lib/format'
import { useProject } from './ProjectContext'

export default function ReportTab() {
  const { id, project, lastScan, findings } = useProject()
  const { data } = useApi(lastScan ? `/api/projects/${id}/report?format=json` : null, [findings.map((f) => f.status).join()])
  const dl = [
    { href: downloadUrl(`/api/projects/${id}/report`), icon: FileDown, t: 'PDF report', d: 'Scores, findings, verification matrix, explanations and diffs' },
    { href: downloadUrl(`/api/projects/${id}/report?format=md`), icon: FileText, t: 'Markdown report', d: 'Same content as Markdown, for PRs and wikis' },
    { href: downloadUrl(`/api/projects/${id}/download`), icon: FileArchive, t: 'Patched source (.zip)', d: 'Firmware tree with every verified patch applied' },
    { href: downloadUrl(`/api/projects/${id}/download?version=original`), icon: FileCode2, t: 'Original source (.zip)', d: 'As uploaded, for comparison' },
  ]
  if (!lastScan) return <Empty icon={FileDown} title="No report yet">Run a scan first.</Empty>
  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {dl.map((x) => (
          <a key={x.t} href={x.href} className="card flex items-start gap-3 p-4 hover:border-cyan-700">
            <x.icon className="h-6 w-6 shrink-0 text-cyan-400" />
            <div><div className="font-medium text-slate-100">{x.t}</div><div className="text-xs text-slate-500">{x.d}</div></div>
          </a>
        ))}
      </div>
      {data && (
        <div className="card">
          <div className="card-h">
            <div className="card-t">Summary · {project.name}</div>
            <div className="flex items-center gap-3"><ScoreGauge score={data.scoreBefore} size={56} label="" /><span className="text-slate-500">→</span><ScoreGauge score={data.scoreAfter} size={56} label="" /></div>
          </div>
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-2">#</th><th>Severity</th><th>CWE</th><th>Location</th><th>Status</th><th>Fix</th>{STEPS.map((s) => <th key={s} className="text-center normal-case">{s === 'staticRescan' ? 'rescan' : s.slice(0, 5)}</th>)}</tr></thead>
            <tbody>
              {data.findings.map(({ finding: f, patch: p, verification: v }) => (
                <tr key={f._id} className="border-t border-slate-800">
                  <td className="px-4 py-2 text-slate-500">{f.rank}</td>
                  <td><SeverityBadge severity={f.severity} /></td>
                  <td className="mono text-xs">{f.cwe}</td>
                  <td className="mono text-xs text-slate-400">{f.file}:{f.line}</td>
                  <td><StatusBadge status={f.status} /></td>
                  <td className="text-xs text-slate-400">{p ? `${p.strategy}${p.ruleId ? ` ${p.ruleId}` : ''}` : '—'}</td>
                  {STEPS.map((s) => <td key={s} className="text-center"><span className="inline-flex"><StepIcon status={v?.[s]?.status} className="h-4 w-4" /></span></td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
