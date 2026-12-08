import { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { ShieldCheck, ScanSearch, Wrench, FlaskConical, MessageSquareText, Router } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { ErrorBox, Spinner } from '../components/ui'
import ServerStatus from '../components/ServerStatus'

const DEMO = [
  { role: 'Developer', email: 'dev@shieldai.dev', password: 'Dev@12345' },
  { role: 'Admin', email: 'admin@shieldai.dev', password: 'Admin@12345' },
  { role: 'Viewer', email: 'viewer@shieldai.dev', password: 'Viewer@12345' },
]
const STEPS = [
  { icon: ScanSearch, t: 'Detect', d: 'cppcheck, flawfinder, clang-tidy + custom rules, de-duplicated and ranked' },
  { icon: Wrench, t: 'Repair', d: 'deterministic fix rules first, code LLM with feedback when rules cannot' },
  { icon: FlaskConical, t: 'Prove', d: 'compile, ASan/UBSan, static re-scan, functional equivalence, performance' },
  { icon: MessageSquareText, t: 'Explain', d: 'plain-English root cause, exploit scenario and risk reduced' },
  { icon: Router, t: 'Deploy', d: 'simulated OTA rollout to a virtual device fleet' },
]

export default function AuthPage({ mode }) {
  const { login, register, user } = useAuth()
  const nav = useNavigate()
  const loc = useLocation()
  const [form, setForm] = useState({ name: '', email: '', password: '', role: 'developer' })
  const [err, setErr] = useState(null)
  const [busy, setBusy] = useState(false)
  if (user) setTimeout(() => nav(loc.state?.from || '/', { replace: true }))
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })

  const submit = async (e) => {
    e.preventDefault()
    setErr(null)
    setBusy(true)
    try {
      if (mode === 'login') await login(form.email, form.password)
      else await register(form)
      nav(loc.state?.from || '/', { replace: true })
    } catch (e2) {
      setErr(e2)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid min-h-full lg:grid-cols-2">
      <div className="hidden flex-col justify-between border-r border-slate-800 bg-gradient-to-br from-ink-900 via-ink-950 to-cyan-950/40 p-12 lg:flex">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-8 w-8 text-cyan-400" />
          <span className="text-xl font-semibold text-slate-100">IoT ShieldAI</span>
        </div>
        <div>
          <h1 className="max-w-lg text-4xl font-semibold leading-tight text-slate-50">Find, fix and <span className="text-cyan-300">prove</span> fixes for vulnerabilities in IoT firmware.</h1>
          <p className="mt-4 max-w-lg text-slate-400">Upload C/C++ firmware. Every generated patch is compiled, fuzzed under sanitizers, re-scanned and checked for identical behaviour before it reaches a device.</p>
          <div className="mt-10 space-y-4">
            {STEPS.map((s, i) => (
              <div key={s.t} className="flex items-start gap-3">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-cyan-500/30 bg-cyan-500/10 text-cyan-300"><s.icon className="h-4 w-4" /></div>
                <div><div className="text-sm font-medium text-slate-200">{i + 1}. {s.t}</div><div className="text-sm text-slate-500">{s.d}</div></div>
              </div>
            ))}
          </div>
        </div>
        <div className="text-xs text-slate-600">AI Manthan · Automated Vulnerability Repair for IoT Firmware</div>
      </div>

      <div className="flex items-center justify-center p-6">
        <div className="w-full max-w-sm">
          <h2 className="text-2xl font-semibold text-slate-100">{mode === 'login' ? 'Sign in' : 'Create an account'}</h2>
          <p className="mt-1 text-sm text-slate-500">{mode === 'login' ? 'Use a demo account or your own.' : 'Developers can upload and repair firmware; viewers have read-only access.'}</p>
          <form onSubmit={submit} className="mt-6 space-y-4">
            {mode === 'register' && (
              <div><label className="label" htmlFor="name">Name</label><input id="name" className="input" value={form.name} onChange={set('name')} required /></div>
            )}
            <div><label className="label" htmlFor="email">Email</label><input id="email" type="email" className="input" value={form.email} onChange={set('email')} required autoComplete="email" /></div>
            <div><label className="label" htmlFor="password">Password</label><input id="password" type="password" className="input" value={form.password} onChange={set('password')} required minLength={mode === 'register' ? 8 : 1} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} /></div>
            {mode === 'register' && (
              <div><label className="label" htmlFor="role">Role</label>
                <select id="role" className="input" value={form.role} onChange={set('role')}><option value="developer">Developer</option><option value="viewer">Viewer (read-only)</option></select>
              </div>
            )}
            <ErrorBox error={err} />
            <button className="btn-primary w-full" disabled={busy}>{busy && <Spinner />}{mode === 'login' ? 'Sign in' : 'Create account'}</button>
          </form>
          {mode === 'login' && (
            <div className="mt-6">
              <div className="label">Demo accounts</div>
              <div className="grid grid-cols-3 gap-2">
                {DEMO.map((d) => (
                  <button key={d.role} type="button" className="btn-secondary px-2 py-1.5 text-xs" onClick={() => setForm({ ...form, email: d.email, password: d.password })}>{d.role}</button>
                ))}
              </div>
            </div>
          )}
          <ServerStatus />
          <div className="mt-6 text-sm text-slate-500">
            {mode === 'login' ? <>No account? <Link className="text-cyan-400 hover:underline" to="/register">Register</Link></> : <>Already registered? <Link className="text-cyan-400 hover:underline" to="/login">Sign in</Link></>}
          </div>
        </div>
      </div>
    </div>
  )
}
