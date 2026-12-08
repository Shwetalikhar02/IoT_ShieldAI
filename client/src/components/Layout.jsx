import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import { LayoutDashboard, FolderPlus, Router as RouterIcon, FileBarChart2, Users, LogOut, ShieldCheck, Cpu, Network } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { useApi } from '../hooks/useApi'

const nav = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/projects/new', label: 'New project', icon: FolderPlus, roles: ['admin', 'developer'] },
  { to: '/fleet', label: 'IoT Fleet', icon: RouterIcon },
  { to: '/reports', label: 'Reports', icon: FileBarChart2 },
  { to: '/cluster', label: 'Cluster', icon: Network },
  { to: '/admin/users', label: 'Users & roles', icon: Users, roles: ['admin'] },
]

function SystemStatus() {
  const { data } = useApi('/api/system')
  if (!data) return null
  const Dot = ({ ok }) => <span className={`inline-block h-1.5 w-1.5 rounded-full ${ok ? 'bg-emerald-400' : 'bg-amber-400'}`} />
  const tools = Object.entries(data.tools || {})
  return (
    <div className="space-y-1.5 rounded-lg border border-slate-800 bg-ink-950/60 p-3 text-[11px] text-slate-400">
      <div className="flex items-center gap-1.5 font-semibold uppercase tracking-wide text-slate-500"><Cpu className="h-3 w-3" /> Engine</div>
      <div className="flex items-center gap-1.5"><Dot ok /> Sandbox: <span className="text-slate-300">{data.sandbox}</span></div>
      <div className="flex items-center gap-1.5"><Dot ok={data.queue === 'bullmq'} /> Queue: <span className="text-slate-300">{data.queue === 'bullmq' ? 'BullMQ + Redis' : 'in-process'}</span></div>
      <div className="flex items-center gap-1.5" title={data.llm.error || ''}><Dot ok={data.llm.configured && data.llm.healthy !== false} /> LLM: <span className="truncate text-slate-300">{data.llm.configured ? data.llm.model : 'rules only'}</span></div>
      <div className="flex flex-wrap gap-1 pt-1">
        {tools.map(([t, ok]) => <span key={t} className={`rounded px-1 ${ok ? 'bg-emerald-500/10 text-emerald-300' : 'bg-slate-800 text-slate-500 line-through'}`}>{t}</span>)}
      </div>
    </div>
  )
}

export default function Layout() {
  const { user, logout, can } = useAuth()
  const navigate = useNavigate()
  return (
    <div className="flex h-full">
      <aside className="flex w-60 shrink-0 flex-col border-r border-slate-800 bg-ink-900/70">
        <div className="flex items-center gap-2 px-5 py-5">
          <div className="rounded-lg bg-cyan-500/15 p-1.5"><ShieldCheck className="h-6 w-6 text-cyan-400" /></div>
          <div>
            <div className="font-semibold leading-tight text-slate-100">IoT ShieldAI</div>
            <div className="text-[11px] text-slate-500">AI Manthan · firmware repair</div>
          </div>
        </div>
        <nav className="flex-1 space-y-0.5 px-3">
          {nav.filter((n) => !n.roles || can(...n.roles)).map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm ${isActive ? 'bg-cyan-500/10 text-cyan-300' : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'}`}>
              <n.icon className="h-4 w-4" /> {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="space-y-3 p-3">
          <SystemStatus />
          <div className="flex items-center gap-2 rounded-lg border border-slate-800 px-3 py-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-800 text-sm font-semibold text-cyan-300">{user?.name?.[0]?.toUpperCase()}</div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm text-slate-200">{user?.name}</div>
              <div className="text-[11px] capitalize text-slate-500">{user?.role}</div>
            </div>
            <button title="Log out" onClick={() => { logout(); navigate('/login') }} className="rounded p-1.5 text-slate-500 hover:bg-slate-800 hover:text-slate-200"><LogOut className="h-4 w-4" /></button>
          </div>
        </div>
      </aside>
      <main className="min-w-0 flex-1 overflow-y-auto"><Outlet /></main>
    </div>
  )
}
