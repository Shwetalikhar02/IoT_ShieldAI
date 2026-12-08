import { useEffect, useState } from 'react'
import { Server, CheckCircle2, AlertTriangle, XCircle, Loader2 } from 'lucide-react'
import { checkApi, getApiUrl, setApiUrl, buildApiUrl, normalizeApiUrl, discoverApiUrl } from '../api/client'

const STATE = {
  checking: { icon: Loader2, cls: 'text-slate-400 animate-spin', label: 'Checking…' },
  online: { icon: CheckCircle2, cls: 'text-emerald-400', label: 'Online' },
  degraded: { icon: AlertTriangle, cls: 'text-amber-400', label: 'Degraded' },
  wrong: { icon: XCircle, cls: 'text-red-400', label: 'Not an IoT ShieldAI API' },
  offline: { icon: XCircle, cls: 'text-red-400', label: 'Unreachable' },
}

/** Backend connection status, with a way to point the web app at a different backend without rebuilding. */
export default function ServerStatus() {
  const [base, setBase] = useState(getApiUrl())
  const [result, setResult] = useState({ status: 'checking', message: '' })
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(base)

  const probe = async (b) => {
    setResult({ status: 'checking', message: 'Contacting server (a sleeping free-tier server can take up to a minute)…' })
    const r = await checkApi(b)
    setResult(r)
    if (r.status !== 'online') setEditing(true)
    return r
  }
  useEffect(() => {
    // the hosting platform may tell us the backend address at runtime (BACKEND_URL)
    discoverApiUrl().then(() => {
      setBase(getApiUrl())
      setDraft(getApiUrl())
      probe(getApiUrl())
    })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (e) => {
    e.preventDefault()
    const n = setApiUrl(draft)
    setBase(getApiUrl())
    setDraft(n)
    const r = await probe(getApiUrl())
    if (r.ok) setEditing(false)
  }
  const reset = () => {
    setApiUrl('')
    setBase(getApiUrl())
    setDraft(buildApiUrl())
    probe(getApiUrl())
  }

  const S = STATE[result.status] || STATE.offline
  return (
    <div className="mt-6 rounded-lg border border-slate-800 bg-ink-900/60 p-3 text-xs" data-testid="server-status">
      <div className="flex items-center gap-2">
        <Server className="h-3.5 w-3.5 text-slate-500" />
        <span className="text-slate-400">Server</span>
        <span className="truncate font-mono text-slate-300" title={base || window.location.origin}>{base || window.location.origin}</span>
        <span className="ml-auto flex shrink-0 items-center gap-1">
          <S.icon className={`h-3.5 w-3.5 ${S.cls}`} />
          <span className="text-slate-300">{S.label}</span>
        </span>
      </div>
      {result.message && result.status !== 'online' && <div className="mt-1.5 text-slate-500">{result.message}</div>}
      {editing ? (
        <form onSubmit={save} className="mt-2 space-y-2">
          <label className="label" htmlFor="api-url">Backend URL</label>
          <input id="api-url" className="input font-mono text-xs" placeholder="https://your-service.onrender.com" value={draft} onChange={(e) => setDraft(e.target.value)} />
          {draft && normalizeApiUrl(draft) !== draft.trim() && <div className="text-slate-500">Will use <span className="font-mono">{normalizeApiUrl(draft)}</span></div>}
          <div className="flex gap-2">
            <button className="btn-secondary px-2 py-1 text-xs">Save &amp; test</button>
            {getApiUrl() !== buildApiUrl() && <button type="button" className="btn-secondary px-2 py-1 text-xs" onClick={reset}>Use default</button>}
            <button type="button" className="ml-auto px-2 py-1 text-slate-500 hover:text-slate-300" onClick={() => probe(base)}>Retry</button>
          </div>
        </form>
      ) : (
        <button type="button" className="mt-1.5 text-slate-500 hover:text-cyan-300" onClick={() => setEditing(true)}>Change server</button>
      )}
    </div>
  )
}
