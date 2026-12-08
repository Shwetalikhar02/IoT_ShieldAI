import { useParams } from 'react-router-dom'
import { Bug, Crosshair, ShieldCheck, TrendingDown, MessageSquareText, Bot, BookOpen } from 'lucide-react'
import { useApi } from '../../hooks/useApi'
import { Empty, ScoreGauge, SeverityBadge } from '../../components/ui'
import { SEVERITIES, SEV_RAMP } from '../../lib/format'
import { useProject } from './ProjectContext'
import { SideList } from './PatchList'

function Section({ icon: Icon, title, children, tone }) {
  return (
    <div className="card p-4">
      <div className={`mb-2 flex items-center gap-2 text-sm font-semibold ${tone}`}><Icon className="h-4 w-4" />{title}</div>
      <p className="whitespace-pre-line text-sm leading-relaxed text-slate-300">{children}</p>
    </div>
  )
}

export default function ExplainTab() {
  const { patchId } = useParams()
  const { id, findings, project, stats } = useProject()
  const withPatch = findings.filter((f) => f.patch && ['verified', 'needs_manual_review'].includes(f.patch.status))
  const sel = withPatch.find((f) => f.patch._id === patchId) || withPatch[0]
  const { data } = useApi(sel ? `/api/patches/${sel.patch._id}/explanation` : null)
  const e = data?.explanation
  const before = stats?.findings
  const after = stats?.open

  return (
    <div className="flex h-full min-h-[600px]">
      <SideList items={withPatch.map((f) => ({ key: f.patch._id, ...f, status: f.patch.status }))} active={sel?.patch._id} to={(x) => `/projects/${id}/explain/${x.key}`} empty="Explanations appear once patches are generated." />
      <div className="min-w-0 flex-1 space-y-4 overflow-y-auto p-6">
        {before && (
          <div className="card flex flex-wrap items-center gap-8 p-5">
            <div className="flex items-center gap-4">
              <ScoreGauge score={project.scoreBefore} size={96} label="before" />
              <TrendingDown className="h-6 w-6 rotate-180 text-emerald-400" />
              <ScoreGauge score={project.scoreAfter} size={96} label="after" />
            </div>
            <div className="min-w-[260px] flex-1">
              <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Open findings, before → after <span className="normal-case tracking-normal text-slate-600">(faint = before, solid = still open)</span></div>
              <div className="space-y-1.5">
                {SEVERITIES.map((s) => (
                  <div key={s} className="flex items-center gap-3 text-sm">
                    <span className="w-16 capitalize text-slate-400">{s}</span>
                    <div className="relative h-2 flex-1 overflow-hidden rounded bg-slate-800/60" title={`${before[s]} before, ${after[s]} still open`}>
                      <div className="absolute inset-y-0 left-0 rounded opacity-25" style={{ width: `${before.total ? (before[s] / before.total) * 100 : 0}%`, background: SEV_RAMP[s] }} />
                      <div className="absolute inset-y-0 left-0 rounded" style={{ width: `${before.total ? (after[s] / before.total) * 100 : 0}%`, background: SEV_RAMP[s] }} />
                    </div>
                    <span className="w-14 text-right tabular-nums text-slate-300">{before[s]} → {after[s]}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
        {!sel ? <Empty icon={MessageSquareText} title="Nothing to explain yet">Fix a finding to get a plain-English explanation of the bug, how it can be exploited and why the patch works.</Empty> : (
          <>
            <div className="flex items-center gap-3">
              <SeverityBadge severity={sel.severity} />
              <h2 className="text-lg font-semibold text-slate-100">{e?.title || sel.title}</h2>
              {e && <span className="chip ml-auto bg-slate-800 text-slate-400">{e.source === 'llm' ? <Bot className="h-3 w-3" /> : <BookOpen className="h-3 w-3" />}{e.source === 'llm' ? 'LLM generated' : 'knowledge base'}</span>}
            </div>
            <div className="mono text-xs text-slate-500">{sel.file}:{sel.line}{sel.function ? ` in ${sel.function}()` : ''} · <code className="text-slate-400">{sel.snippet}</code></div>
            {!e ? <div className="text-sm text-slate-500">Explanation is generated after verification...</div> : (
              <div className="grid gap-4 xl:grid-cols-2">
                <Section icon={Bug} title="What is the bug?" tone="text-orange-300">{e.summary}</Section>
                <Section icon={Crosshair} title="How can it be exploited?" tone="text-red-300">{e.exploitScenario}</Section>
                <Section icon={ShieldCheck} title="Why the fix works" tone="text-emerald-300">{e.whyItWorks}</Section>
                <Section icon={TrendingDown} title="Risk reduced" tone="text-cyan-300">{e.riskReduced}</Section>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
