import { Link } from 'react-router-dom'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { FolderPlus, ShieldCheck, Bug, Wrench, Gauge, ChevronRight } from 'lucide-react'
import { useApi, useDebounced } from '../hooks/useApi'
import { useAuth } from '../context/AuthContext'
import { useSocketEvent } from '../socket'
import { Empty, ErrorBox, PageLoader, ScoreGauge, Stat, StatusBadge } from '../components/ui'
import { CHART, SEVERITIES, SEV_RAMP, scoreColor, timeAgo } from '../lib/format'

function ChartTip({ active, payload, label }) {
  if (!active || !payload?.length) return null
  return (
    <div className="rounded-lg border border-slate-700 bg-ink-900/95 px-3 py-2 text-xs shadow-xl">
      <div className="mb-1 font-medium text-slate-200">{label}</div>
      {payload.map((p) => (
        <div key={p.dataKey} className="flex items-center gap-2 text-slate-300">
          <span className="h-2 w-2 rounded-sm" style={{ background: p.color }} /> <span className="capitalize">{p.name}</span>
          <span className="ml-auto pl-4 tabular-nums text-slate-100">{p.value}</span>
        </div>
      ))}
    </div>
  )
}

const axis = { stroke: CHART.axis, fontSize: 11, tickLine: false, axisLine: false }

export default function Dashboard() {
  const { can } = useAuth()
  const { data, error, loading, reload } = useApi('/api/projects')
  const refresh = useDebounced(reload, 800)
  useSocketEvent('project:score', refresh)
  if (loading) return <PageLoader />
  const projects = data?.projects || []
  const scanned = projects.filter((p) => p.stats?.findings)
  const totalFindings = scanned.reduce((s, p) => s + p.stats.findings.total, 0)
  const fixed = scanned.reduce((s, p) => s + (p.stats.fixed || 0), 0)
  const avgAfter = scanned.length ? Math.round(scanned.reduce((s, p) => s + (p.scoreAfter ?? 0), 0) / scanned.length) : null
  const avgBefore = scanned.length ? Math.round(scanned.reduce((s, p) => s + (p.scoreBefore ?? 0), 0) / scanned.length) : null
  const short = (n) => (n.length > 18 ? `${n.slice(0, 17)}…` : n)
  const sevData = scanned.map((p) => ({ name: short(p.name), ...Object.fromEntries(SEVERITIES.map((s) => [s, p.stats.open[s]])) }))
  const scoreData = scanned.map((p) => ({ name: short(p.name), before: p.scoreBefore, after: p.scoreAfter }))

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-8">
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-slate-100">Security dashboard</h1>
          <p className="text-sm text-slate-500">Firmware projects, their open vulnerabilities and security score.</p>
        </div>
        {can('admin', 'developer') && <Link to="/projects/new" className="btn-primary"><FolderPlus className="h-4 w-4" /> New project</Link>}
      </div>
      <ErrorBox error={error} />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Projects" value={projects.length} sub={`${scanned.length} scanned`} />
        <Stat label="Findings" value={totalFindings} sub="across latest scans" />
        <Stat label="Verified fixes" value={fixed} sub="patched & proven" />
        <Stat label="Avg. security score" value={avgAfter ?? '--'} sub={avgBefore != null ? `was ${avgBefore} before repair` : 'run a scan'} color={scoreColor(avgAfter)} />
      </div>

      {scanned.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="card">
            <div className="card-h"><div className="card-t">Open findings by severity</div></div>
            <div className="h-64 p-3">
              <ResponsiveContainer>
                <BarChart data={sevData} barCategoryGap="30%">
                  <CartesianGrid stroke={CHART.grid} vertical={false} />
                  <XAxis dataKey="name" {...axis} />
                  <YAxis allowDecimals={false} {...axis} width={28} />
                  <Tooltip content={<ChartTip />} cursor={{ fill: '#ffffff08' }} />
                  <Legend iconType="square" iconSize={8} wrapperStyle={{ fontSize: 11, color: CHART.text }} />
                  {[...SEVERITIES].reverse().map((s, i) => (
                    <Bar key={s} dataKey={s} name={s} stackId="sev" fill={SEV_RAMP[s]} stroke={CHART.surface} strokeWidth={2} radius={i === 3 ? [4, 4, 0, 0] : 0} maxBarSize={48} />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
          <div className="card">
            <div className="card-h"><div className="card-t">Security score before vs after repair</div><span className="text-xs text-slate-500">0-100, higher is safer</span></div>
            <div className="h-64 p-3">
              <ResponsiveContainer>
                <BarChart data={scoreData} barGap={2} barCategoryGap="30%">
                  <CartesianGrid stroke={CHART.grid} vertical={false} />
                  <XAxis dataKey="name" {...axis} />
                  <YAxis domain={[0, 100]} {...axis} width={28} />
                  <Tooltip content={<ChartTip />} cursor={{ fill: '#ffffff08' }} />
                  <Legend iconType="square" iconSize={8} wrapperStyle={{ fontSize: 11, color: CHART.text }} />
                  <Bar dataKey="before" name="before" fill={CHART.before} radius={[4, 4, 0, 0]} maxBarSize={36} />
                  <Bar dataKey="after" name="after" fill={CHART.after} radius={[4, 4, 0, 0]} maxBarSize={36} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      <div className="card">
        <div className="card-h"><div className="card-t">Projects</div></div>
        {!projects.length ? (
          <Empty icon={ShieldCheck} title="No firmware projects yet" action={can('admin', 'developer') && <Link to="/projects/new" className="btn-primary">Create your first project</Link>}>
            Upload a zip of C/C++ firmware, paste code, import a GitHub repo or load the bundled MQTT gateway demo.
          </Empty>
        ) : (
          <div className="divide-y divide-slate-800">
            {projects.map((p) => (
              <Link key={p._id} to={`/projects/${p._id}`} className="flex items-center gap-5 px-4 py-4 hover:bg-slate-800/30">
                <ScoreGauge score={p.stats?.findings ? p.scoreAfter : null} size={64} label="" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-medium text-slate-100">{p.name}</span>
                    <StatusBadge status={p.status} />
                  </div>
                  <div className="mt-0.5 truncate text-sm text-slate-500">{p.description || `${p.source} project`}</div>
                  <div className="mt-1 flex flex-wrap gap-x-4 text-xs text-slate-500">
                    <span>{p.fileCount} files · {p.loc} LOC · {p.language}</span>
                    {p.owner?.name && <span>owner {p.owner.name}</span>}
                    <span>updated {timeAgo(p.updatedAt)}</span>
                  </div>
                </div>
                {p.stats?.findings ? (
                  <div className="hidden items-center gap-6 text-center md:flex">
                    <div><div className="flex items-center gap-1 text-lg font-semibold tabular-nums text-slate-200"><Bug className="h-4 w-4 text-orange-400" />{p.stats.open.total}</div><div className="text-[10px] uppercase text-slate-500">open</div></div>
                    <div><div className="flex items-center gap-1 text-lg font-semibold tabular-nums text-slate-200"><Wrench className="h-4 w-4 text-emerald-400" />{p.stats.fixed}</div><div className="text-[10px] uppercase text-slate-500">fixed</div></div>
                    <div><div className="flex items-center gap-1 text-lg font-semibold tabular-nums text-slate-200"><Gauge className="h-4 w-4 text-slate-400" />{p.scoreBefore}→{p.scoreAfter}</div><div className="text-[10px] uppercase text-slate-500">score</div></div>
                  </div>
                ) : <span className="text-sm text-slate-500">not scanned</span>}
                <ChevronRight className="h-5 w-5 text-slate-600" />
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
