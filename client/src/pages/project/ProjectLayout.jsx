import { useCallback, useEffect, useState } from 'react'
import { NavLink, Outlet, useNavigate, useParams } from 'react-router-dom'
import { FolderTree, Bug, Wrench, FlaskConical, MessageSquareText, FileDown, ScanSearch, Sparkles, Trash2, ArrowRight } from 'lucide-react'
import { api } from '../../api/client'
import { useApi, useDebounced } from '../../hooks/useApi'
import { useProjectRoom, useSocketEvent } from '../../socket'
import { ErrorBox, PageLoader, ProgressBar, ScoreGauge, Spinner, StatusBadge } from '../../components/ui'
import { useToast } from '../../components/Toast'
import { ProjectCtx } from './ProjectContext'

const TABS = [
  { to: '', label: 'Files', icon: FolderTree, end: true },
  { to: 'findings', label: 'Findings', icon: Bug },
  { to: 'repair', label: 'Repair', icon: Wrench },
  { to: 'verify', label: 'Verification', icon: FlaskConical },
  { to: 'explain', label: 'Explainability', icon: MessageSquareText },
  { to: 'report', label: 'Report', icon: FileDown },
]

export default function ProjectLayout() {
  const { id } = useParams()
  const nav = useNavigate()
  const toast = useToast()
  const proj = useApi(`/api/projects/${id}`)
  const fnd = useApi(`/api/projects/${id}/findings`)
  const [scanProgress, setScanProgress] = useState(null)
  const [live, setLive] = useState({}) // patchId -> { steps, stage, message, attempt, findingId }
  const [busy, setBusy] = useState(null)

  useProjectRoom(id)
  const reloadAll = useCallback(() => {
    proj.reload()
    fnd.reload()
  }, [proj.reload, fnd.reload])
  const refresh = useDebounced(reloadAll, 400)

  useSocketEvent('scan:progress', (e) => {
    if (e.projectId !== id) return
    setScanProgress(e.done ? null : e)
    if (e.done) {
      setLive({})
      reloadAll()
      if (e.error) toast(e.message, 'error')
      else toast(e.message, 'success')
    } else if (e.stage === 'start') proj.reload()
  })
  useSocketEvent('repair:progress', (e) => {
    if (e.projectId !== id) return
    setLive((l) => {
      const prev = l[e.patchId] || { steps: {} }
      const resetSteps = e.stage === 'verifying' || e.stage === 'start'
      return { ...l, [e.patchId]: { ...prev, steps: resetSteps ? {} : prev.steps, stage: e.stage, message: e.message, attempt: e.attempt, status: e.status, findingId: e.findingId, strategy: e.strategy } }
    })
    refresh()
  })
  useSocketEvent('verify:step', (e) => {
    if (e.projectId !== id) return
    setLive((l) => {
      const prev = l[e.patchId] || { steps: {} }
      return { ...l, [e.patchId]: { ...prev, findingId: e.findingId, attempt: e.attempt, steps: { ...prev.steps, [e.step]: { status: e.status, summary: e.summary, metrics: e.metrics } } } }
    })
  })
  useSocketEvent('project:score', (e) => e.projectId === id && refresh())

  // resume the progress bar if we open a project mid-scan
  useEffect(() => {
    if (proj.data?.project?.status === 'scanning' && !scanProgress) setScanProgress({ percent: proj.data.lastScan?.progress || 5, message: 'Scan in progress...' })
  }, [proj.data?.project?.status])

  const act = async (key, fn, okMsg) => {
    setBusy(key)
    try {
      const r = await fn()
      if (okMsg) toast(typeof okMsg === 'function' ? okMsg(r) : okMsg, 'success')
      reloadAll()
      return r
    } catch (e) {
      toast(e.message, 'error')
    } finally {
      setBusy(null)
    }
  }
  const runScan = () => act('scan', async () => {
    setScanProgress({ percent: 1, message: 'Queued...' })
    return api.post(`/api/projects/${id}/scan`)
  }).then((r) => !r && setScanProgress(null))
  const fixAll = () => act('fixall', () => api.post(`/api/scans/${proj.data.lastScan._id}/repair-all`), (r) => `Queued ${r.queued} repairs. Each patch is verified before it is applied.`)
  const repair = (findingId, forceLlm = false) => act(`repair:${findingId}`, () => api.post(`/api/findings/${findingId}/repair`, { forceLlm }), 'Repair queued')
  const remove = async () => {
    if (!window.confirm('Delete this project and all its scans, patches and files?')) return
    await act('delete', () => api.del(`/api/projects/${id}`), 'Project deleted')
    nav('/')
  }

  if (proj.loading && !proj.data) return <PageLoader />
  if (proj.error) return <div className="p-8"><ErrorBox error={proj.error} /></div>
  const { project, lastScan, stats, canWrite } = proj.data
  const findings = fnd.data?.findings || []
  const openCount = findings.filter((f) => ['open', 'manual_review'].includes(f.status)).length
  const fixing = findings.filter((f) => f.status === 'fixing').length
  const scanning = project.status === 'scanning' || Boolean(scanProgress)

  const ctx = { id, project, lastScan, stats, canWrite, findings, reloadAll, reloadFindings: fnd.reload, live, busy, repair, fixAll, runScan, scanning }
  return (
    <ProjectCtx.Provider value={ctx}>
      <div className="flex h-full flex-col">
        <div className="border-b border-slate-800 bg-ink-900/50 px-8 pt-6">
          <div className="flex flex-wrap items-center gap-6">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-3">
                <h1 className="truncate text-xl font-semibold text-slate-100">{project.name}</h1>
                <StatusBadge status={project.status} />
              </div>
              <div className="mt-1 text-sm text-slate-500">{project.files.length} files · {project.loc} LOC · {project.language} · source: {project.source} · firmware v{project.firmwareVersion}</div>
            </div>
            {stats?.findings && (
              <div className="flex items-center gap-3">
                <ScoreGauge score={project.scoreBefore} size={70} label="before" />
                <ArrowRight className="h-5 w-5 text-slate-600" />
                <ScoreGauge score={project.scoreAfter} size={70} label="after" />
              </div>
            )}
            {canWrite && (
              <div className="flex items-center gap-2">
                <button className="btn-secondary" onClick={runScan} disabled={scanning || fixing > 0}>{busy === 'scan' || scanning ? <Spinner /> : <ScanSearch className="h-4 w-4" />} {lastScan ? 'Re-scan' : 'Run scan'}</button>
                <button className="btn-primary" onClick={fixAll} disabled={!lastScan || !openCount || scanning || fixing > 0}>{busy === 'fixall' || fixing > 0 ? <Spinner /> : <Sparkles className="h-4 w-4" />} {fixing > 0 ? `Fixing ${fixing}...` : `Fix all (${openCount})`}</button>
                <button className="btn-ghost px-2" title="Delete project" onClick={remove}><Trash2 className="h-4 w-4" /></button>
              </div>
            )}
          </div>
          {scanProgress && (
            <div className="mt-4">
              <div className="mb-1 flex justify-between text-xs text-slate-400"><span>{scanProgress.message}</span><span>{scanProgress.percent}%</span></div>
              <ProgressBar value={scanProgress.percent} />
            </div>
          )}
          <nav className="mt-4 flex gap-1">
            {TABS.map((t) => (
              <NavLink key={t.label} to={t.to} end={t.end} className={({ isActive }) => `tab ${isActive ? 'tab-active' : ''}`}>
                <t.icon className="h-4 w-4" />{t.label}
                {t.label === 'Findings' && stats?.open?.total > 0 && <span className="rounded bg-slate-800 px-1.5 text-[10px] text-slate-300">{stats.open.total}</span>}
              </NavLink>
            ))}
          </nav>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto"><Outlet /></div>
      </div>
    </ProjectCtx.Provider>
  )
}
