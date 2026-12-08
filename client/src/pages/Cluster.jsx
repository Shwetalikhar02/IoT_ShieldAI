import { useEffect } from 'react'
import { Server, Cpu, Database, Activity, CircleDot } from 'lucide-react'
import { useApi } from '../hooks/useApi'
import { ErrorBox, PageLoader, Stat } from '../components/ui'
import { timeAgo } from '../lib/format'

const ROLE_STYLE = {
  api: 'border-sky-700/60 bg-sky-950/40 text-sky-300',
  worker: 'border-violet-700/60 bg-violet-950/40 text-violet-300',
  all: 'border-slate-700 bg-slate-900 text-slate-300',
}
const ROLE_LABEL = { api: 'API', worker: 'Worker', all: 'API + worker' }
const fmtS = (ms) => (ms >= 60000 ? `${(ms / 60000).toFixed(1)} min` : `${(ms / 1000).toFixed(1)} s`)
const sum = (xs) => xs.reduce((a, b) => a + b, 0)

export default function Cluster() {
  const { data, error, loading, reload } = useApi('/api/cluster')
  useEffect(() => {
    const t = setInterval(reload, 2000)
    return () => clearInterval(t)
  }, [reload])
  if (loading && !data) return <PageLoader />
  if (!data) return <ErrorBox error={error} />

  const live = data.nodes.filter((n) => n.alive)
  const consumers = live.filter((n) => n.consumes?.length)
  const q = data.queues || {}
  const waiting = sum(Object.values(q).map((c) => (c.waiting || 0) + (c.delayed || 0)))
  const running = sum(Object.values(q).map((c) => c.active || 0))
  const repairs = sum(consumers.map((n) => n.queues?.repair?.completed || 0))
  const repairMs = sum(consumers.map((n) => n.queues?.repair?.totalMs || 0))
  const slots = sum(consumers.map((n) => (n.queues?.scan?.concurrency || 0) + (n.queues?.repair?.concurrency || 0)))
  const maxDone = Math.max(1, ...consumers.map((n) => (n.queues?.repair?.completed || 0) + (n.queues?.scan?.completed || 0)))
  const o = data.objects || {}

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-100">Processing cluster</h1>
          <p className="text-sm text-slate-500">API and worker nodes, job queues and the shared object store. Refreshes every 2 s.</p>
        </div>
        <div className="flex gap-2 text-xs">
          <span className="rounded-md border border-slate-700 px-2 py-1 text-slate-300">Queue: <b>{data.queueMode === 'bullmq' ? 'BullMQ / Redis' : 'in-process'}</b></span>
          <span className="rounded-md border border-slate-700 px-2 py-1 text-slate-300">Objects: <b>{data.objectStore === 'gridfs' ? 'GridFS (shared)' : 'local disk'}</b></span>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Live nodes" value={live.length} sub={`${consumers.length} processing jobs · ${slots} slots`} />
        <Stat label="Jobs waiting" value={waiting} sub="scan + repair queues" />
        <Stat label="Jobs running" value={running} />
        <Stat label="Repairs done" value={repairs} sub="by live nodes since start" />
        <Stat label="Avg repair" value={repairs ? fmtS(repairMs / repairs) : '–'} sub="generate + 5-step verify" />
      </div>

      <div className="card overflow-hidden">
        <div className="flex items-center gap-2 border-b border-slate-800 px-4 py-3 text-sm font-medium text-slate-200"><Activity className="h-4 w-4 text-slate-500" />Queues</div>
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>{['Queue', 'Waiting', 'Running', 'Delayed', 'Failed', 'Completed'].map((h, i) => <th key={h} className={`px-4 py-2 font-medium ${i ? 'text-right' : ''}`}>{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {Object.entries(q).map(([name, c]) => (
              <tr key={name}>
                <td className="px-4 py-2 font-mono text-slate-200">{name}</td>
                {['waiting', 'active', 'delayed', 'failed', 'completed'].map((k) => <td key={k} className="px-4 py-2 text-right tabular-nums text-slate-300">{c[k] ?? 0}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card overflow-hidden">
        <div className="flex items-center gap-2 border-b border-slate-800 px-4 py-3 text-sm font-medium text-slate-200"><Server className="h-4 w-4 text-slate-500" />Nodes</div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-2 font-medium">Node</th>
                <th className="px-4 py-2 font-medium">Role</th>
                <th className="px-4 py-2 font-medium">Slots</th>
                <th className="px-4 py-2 font-medium">Running now</th>
                <th className="px-4 py-2 font-medium">Jobs done</th>
                <th className="px-4 py-2 text-right font-medium">Avg job</th>
                <th className="px-4 py-2 text-right font-medium">Load · RSS</th>
                <th className="px-4 py-2 text-right font-medium">Heartbeat</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {data.nodes.map((n) => {
                const s = n.queues?.scan || {}
                const r = n.queues?.repair || {}
                const done = (s.completed || 0) + (r.completed || 0)
                const ms = (s.totalMs || 0) + (r.totalMs || 0)
                return (
                  <tr key={n.id} className={n.alive ? '' : 'opacity-50'}>
                    <td className="px-4 py-2">
                      <div className="flex items-center gap-2">
                        <CircleDot className={`h-3.5 w-3.5 ${n.alive ? 'text-emerald-400' : 'text-red-400'}`} aria-label={n.alive ? 'alive' : 'no heartbeat'} />
                        <span className="font-mono text-xs text-slate-200">{n.id}</span>
                        {n.id === data.self && <span className="text-xs text-slate-500">(serving this page)</span>}
                      </div>
                      <div className="ml-5 text-xs text-slate-500">sandbox: {n.sandboxMode || '–'}{n.alive ? '' : ' · no heartbeat'}</div>
                    </td>
                    <td className="px-4 py-2"><span className={`rounded border px-1.5 py-0.5 text-xs ${ROLE_STYLE[n.role] || ROLE_STYLE.all}`}>{ROLE_LABEL[n.role] || n.role}</span></td>
                    <td className="whitespace-nowrap px-4 py-2 text-xs text-slate-400">{n.consumes?.length ? `scan ×${s.concurrency || 0} · repair ×${r.concurrency || 0}` : 'producer only'}</td>
                    <td className="max-w-[260px] px-4 py-2 text-xs">
                      {n.activeJobs?.length ? n.activeJobs.map((j) => (
                        <div key={`${j.queue}${j.jobId}`} className="truncate text-slate-300" title={j.label}><span className="text-slate-500">{j.queue}</span> {j.label} <span className="text-slate-500">· {fmtS(Date.now() - new Date(j.since).getTime())}</span></div>
                      )) : <span className="text-slate-600">idle</span>}
                    </td>
                    <td className="px-4 py-2">
                      {n.consumes?.length ? (
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 w-24 overflow-hidden rounded-full bg-slate-800"><div className="h-full rounded-full bg-violet-400" style={{ width: `${(done / maxDone) * 100}%` }} /></div>
                          <span className="tabular-nums text-xs text-slate-300">{done}</span>
                          {(s.failed || r.failed) ? <span className="text-xs text-red-300">{(s.failed || 0) + (r.failed || 0)} failed</span> : null}
                        </div>
                      ) : <span className="text-xs text-slate-600">–</span>}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums text-xs text-slate-300">{done ? fmtS(ms / done) : '–'}</td>
                    <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums text-xs text-slate-400">{n.load1 ?? '–'} / {n.cpus} · {n.rssMb} MB</td>
                    <td className="whitespace-nowrap px-4 py-2 text-right text-xs text-slate-400">{timeAgo(n.lastSeen)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <div className="card p-4 text-sm">
          <div className="mb-2 flex items-center gap-2 font-medium text-slate-200"><Database className="h-4 w-4 text-slate-500" />Content-addressed object store <span className="text-xs font-normal text-slate-500">(this API node)</span></div>
          <dl className="grid grid-cols-2 gap-y-1 text-xs">
            <dt className="text-slate-500">Backend</dt><dd className="text-slate-300">{o.backend}</dd>
            <dt className="text-slate-500">Writes</dt><dd className="tabular-nums text-slate-300">{o.puts ?? 0} ({o.puts ? Math.round((100 * (o.dedupedPuts || 0)) / o.puts) : 0}% de-duplicated)</dd>
            <dt className="text-slate-500">Reads</dt><dd className="tabular-nums text-slate-300">{o.gets ?? 0} ({o.gets ? Math.round((100 * (o.cacheHits || 0)) / o.gets) : 0}% local cache hits)</dd>
            <dt className="text-slate-500">Bytes uploaded</dt><dd className="tabular-nums text-slate-300">{((o.bytesWritten || 0) / 1024).toFixed(1)} KB</dd>
          </dl>
        </div>
        <div className="card p-4 text-xs text-slate-400">
          <div className="mb-2 flex items-center gap-2 text-sm font-medium text-slate-200"><Cpu className="h-4 w-4 text-slate-500" />How work is distributed</div>
          <ul className="list-disc space-y-1 pl-4">
            <li>Workers compete for jobs on Redis (BullMQ). Add capacity by starting more <span className="font-mono">ROLE=worker</span> processes.</li>
            <li>Files are immutable, hash-addressed objects in MongoDB GridFS, so any worker can rebuild any project version without a shared disk.</li>
            <li>Repairs of different files run in parallel. Repairs of the same file are serialized by a per-file lease and committed with compare-and-swap.</li>
            <li>A worker that dies mid-job stops renewing its lock: BullMQ redelivers the job, and the dead node's file lease is taken over once its heartbeat is stale.</li>
          </ul>
        </div>
      </div>
    </div>
  )
}
