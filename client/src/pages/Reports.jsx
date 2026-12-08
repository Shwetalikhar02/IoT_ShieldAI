import { Link } from 'react-router-dom'
import { FileDown, FileArchive, FileText } from 'lucide-react'
import { downloadUrl } from '../api/client'
import { useApi } from '../hooks/useApi'
import { Empty, PageLoader, ScoreGauge } from '../components/ui'

export default function Reports() {
  const { data, loading } = useApi('/api/projects')
  if (loading) return <PageLoader />
  const projects = (data?.projects || []).filter((p) => p.stats?.findings)
  return (
    <div className="mx-auto max-w-5xl space-y-6 p-8">
      <div><h1 className="text-2xl font-semibold text-slate-100">Reports</h1><p className="text-sm text-slate-500">Download audit reports and patched firmware for every scanned project.</p></div>
      {!projects.length ? <div className="card"><Empty icon={FileDown} title="No scanned projects">Scan a project to generate its report.</Empty></div> : (
        <div className="card divide-y divide-slate-800">
          {projects.map((p) => (
            <div key={p._id} className="flex flex-wrap items-center gap-4 px-4 py-4">
              <div className="flex items-center gap-2"><ScoreGauge score={p.scoreBefore} size={52} label="" /><span className="text-slate-600">→</span><ScoreGauge score={p.scoreAfter} size={52} label="" /></div>
              <div className="min-w-0 flex-1">
                <Link to={`/projects/${p._id}/report`} className="font-medium text-slate-100 hover:text-cyan-300">{p.name}</Link>
                <div className="text-xs text-slate-500">{p.stats.findings.total} findings · {p.stats.fixed} fixed · {p.stats.manualReview} need review</div>
              </div>
              <a className="btn-secondary py-1.5 text-xs" href={downloadUrl(`/api/projects/${p._id}/report`)}><FileDown className="h-3.5 w-3.5" />PDF</a>
              <a className="btn-secondary py-1.5 text-xs" href={downloadUrl(`/api/projects/${p._id}/report?format=md`)}><FileText className="h-3.5 w-3.5" />Markdown</a>
              <a className="btn-secondary py-1.5 text-xs" href={downloadUrl(`/api/projects/${p._id}/download`)}><FileArchive className="h-3.5 w-3.5" />Patched zip</a>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
