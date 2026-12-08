import { NavLink } from 'react-router-dom'
import { SeverityBadge, StatusBadge } from '../../components/ui'

/** Left-hand list of findings (Repair) or patches (Verify/Explain). */
export function SideList({ items, to, active, empty }) {
  return (
    <div className="w-80 shrink-0 overflow-y-auto border-r border-slate-800">
      {!items.length && <div className="p-6 text-sm text-slate-500">{empty}</div>}
      {items.map((x) => (
        <NavLink key={x.key} to={to(x)} className={() => `block border-b border-slate-800/70 px-4 py-3 ${active === x.key ? 'bg-cyan-500/5 shadow-[inset_2px_0_0_#22d3ee]' : 'hover:bg-slate-800/30'}`}>
          <div className="flex items-center gap-2"><SeverityBadge severity={x.severity} /><span className="mono text-xs text-slate-400">{x.cwe}</span><span className="ml-auto"><StatusBadge status={x.status} /></span></div>
          <div className="mt-1 truncate text-sm text-slate-200">{x.title}</div>
          <div className="mono truncate text-xs text-slate-500">{x.file}:{x.line}{x.extra ? ` · ${x.extra}` : ''}</div>
        </NavLink>
      ))}
    </div>
  )
}
