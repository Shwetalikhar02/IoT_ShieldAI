import { useEffect, useMemo, useState } from 'react'
import { Router, Thermometer, Gauge, Cpu, Camera, Send, RotateCcw, CheckCircle2, XCircle, Download, ShieldCheck, Clock } from 'lucide-react'
import { api } from '../api/client'
import { useApi, useDebounced } from '../hooks/useApi'
import { useSocketEvent } from '../socket'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../components/Toast'
import { Empty, PageLoader, ProgressBar, Spinner } from '../components/ui'
import { timeAgo } from '../lib/format'

const ICON = { 'mqtt-gateway': Router, 'temperature-sensor': Thermometer, 'energy-meter': Gauge, actuator: Cpu, 'camera-edge': Camera }
const STAGES = ['queued', 'downloading', 'verifying', 'updated']
const STAGE_ICON = { queued: Clock, downloading: Download, verifying: ShieldCheck, updated: CheckCircle2, failed: XCircle }

export default function Fleet() {
  const { can } = useAuth()
  const toast = useToast()
  const devs = useApi('/api/devices')
  const projs = useApi('/api/projects')
  const deps = useApi('/api/deployments')
  const [progress, setProgress] = useState({}) // deviceId -> live event
  const [selected, setSelected] = useState([])
  const [projectId, setProjectId] = useState('')
  const [busy, setBusy] = useState(false)
  const refresh = useDebounced(() => { devs.reload(); deps.reload() }, 600)

  useSocketEvent('deploy:status', (e) => {
    setProgress((p) => ({ ...p, [e.deviceId]: e }))
    if (['updated', 'failed', 'queued'].includes(e.status)) refresh()
  })
  useSocketEvent('fleet:reset', () => { setProgress({}); refresh() })

  const deployable = useMemo(() => (projs.data?.projects || []).filter((p) => p.stats?.fixed > 0), [projs.data])
  useEffect(() => { if (!projectId && deployable[0]) setProjectId(deployable[0]._id) }, [deployable, projectId])
  const devices = devs.data?.devices || []
  useEffect(() => { if (devices.length && !selected.length) setSelected(devices.map((d) => d._id)) }, [devices.length])

  if (devs.loading) return <PageLoader />
  const toggle = (id) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))
  const deploy = async () => {
    setBusy(true)
    try {
      const r = await api.post('/api/deployments', { projectId, deviceIds: selected })
      toast(`OTA rollout started to ${r.deployments.length} device(s)`, 'success')
      setProgress({})
    } catch (e) {
      toast(e.message, 'error')
    } finally {
      setBusy(false)
    }
  }
  const reset = async () => {
    await api.post('/api/devices/reset')
    setSelected([])
    toast('Fleet reset to factory firmware', 'info')
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-8">
      <div>
        <h1 className="text-2xl font-semibold text-slate-100">IoT fleet · OTA rollout</h1>
        <p className="text-sm text-slate-500">Virtual devices receive the verified, patched firmware bundle over a simulated OTA channel (Socket.io). Each device downloads, checks the SHA-256 and flashes.</p>
      </div>

      {can('admin', 'developer') && (
        <div className="card flex flex-wrap items-end gap-4 p-4">
          <div className="min-w-[260px] flex-1">
            <label className="label">Patched firmware to deploy</label>
            <select className="input" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              {!deployable.length && <option value="">No project with verified patches yet</option>}
              {deployable.map((p) => <option key={p._id} value={p._id}>{p.name} · {p.stats.fixed} verified fix(es) · score {p.scoreAfter}</option>)}
            </select>
          </div>
          <div className="text-sm text-slate-400">{selected.length}/{devices.length} devices selected</div>
          <button className="btn-secondary" onClick={() => setSelected(selected.length === devices.length ? [] : devices.map((d) => d._id))}>{selected.length === devices.length ? 'Select none' : 'Select all'}</button>
          <button className="btn-ghost" onClick={reset}><RotateCcw className="h-4 w-4" />Reset fleet</button>
          <button className="btn-primary" disabled={!projectId || !selected.length || busy} onClick={deploy}>{busy ? <Spinner /> : <Send className="h-4 w-4" />}Deploy patch</button>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        {devices.map((d) => {
          const I = ICON[d.type] || Cpu
          const live = progress[d._id]
          const st = live?.status
          const SI = STAGE_ICON[st]
          const statusTone = d.status === 'online' ? 'bg-emerald-400' : d.status === 'updating' ? 'bg-cyan-400 animate-pulse' : d.status === 'error' ? 'bg-red-400' : 'bg-slate-500'
          return (
            <button key={d._id} type="button" onClick={() => can('admin', 'developer') && toggle(d._id)} className={`card relative p-4 text-left transition ${selected.includes(d._id) ? 'border-cyan-600/70' : ''}`}>
              <div className="flex items-start justify-between">
                <div className="rounded-lg bg-slate-800 p-2"><I className="h-5 w-5 text-cyan-300" /></div>
                <span className="flex items-center gap-1.5 text-xs capitalize text-slate-400"><span className={`h-2 w-2 rounded-full ${statusTone}`} />{d.status}</span>
              </div>
              <div className="mt-3 font-medium text-slate-100">{d.name}</div>
              <div className="text-xs text-slate-500">{d.type} · {d.location}</div>
              <div className="mt-3 flex items-center justify-between text-xs">
                <span className="text-slate-500">firmware</span>
                <span className={`mono ${/shield/.test(d.firmwareVersion) ? 'text-emerald-300' : 'text-slate-300'}`}>v{d.firmwareVersion}</span>
              </div>
              <div className="mt-3 h-14">
                {live ? (
                  <>
                    <div className="mb-1.5 flex items-center gap-1.5 text-xs capitalize text-slate-300">{SI && <SI className={`h-3.5 w-3.5 ${st === 'failed' ? 'text-red-400' : st === 'updated' ? 'text-emerald-400' : 'text-cyan-300'}`} />}{st}{st === 'downloading' ? ` ${live.progress}%` : ''}</div>
                    <ProgressBar value={st === 'updated' ? 100 : st === 'verifying' ? 90 : st === 'downloading' ? live.progress * 0.8 : 3} color={st === 'failed' ? 'bg-red-400' : st === 'updated' ? 'bg-emerald-400' : 'bg-cyan-400'} />
                    <div className="mt-1.5 flex justify-between text-[10px] text-slate-600">{STAGES.map((s) => <span key={s} className={STAGES.indexOf(s) <= STAGES.indexOf(st) ? 'text-slate-300' : ''}>{s}</span>)}</div>
                  </>
                ) : <div className="text-xs text-slate-600">last seen {timeAgo(d.lastSeen)}{d.lastProject ? ` · ${d.lastProject.name}` : ''}</div>}
              </div>
              {selected.includes(d._id) && <CheckCircle2 className="absolute right-3 top-12 h-4 w-4 text-cyan-400" />}
            </button>
          )
        })}
      </div>

      <div className="card">
        <div className="card-h"><div className="card-t">Deployment log</div></div>
        {!deps.data?.deployments?.length ? <Empty title="No deployments yet">Fix and verify at least one finding, then deploy it to the fleet.</Empty> : (
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-2">Device</th><th>Firmware</th><th>From → To</th><th>Status</th><th>SHA-256</th><th>When</th></tr></thead>
            <tbody>
              {deps.data.deployments.map((x) => (
                <tr key={x._id} className="border-t border-slate-800">
                  <td className="px-4 py-2 text-slate-200">{x.device?.name}</td>
                  <td className="text-slate-400">{x.project?.name}</td>
                  <td className="mono text-xs text-slate-400">{x.fromVersion} → <span className="text-emerald-300">{x.toVersion}</span></td>
                  <td className={`capitalize ${x.status === 'updated' ? 'text-emerald-400' : x.status === 'failed' ? 'text-red-400' : 'text-cyan-300'}`}>{x.status}</td>
                  <td className="mono text-xs text-slate-500">{x.checksum?.slice(0, 12)}…</td>
                  <td className="text-xs text-slate-500">{timeAgo(x.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
