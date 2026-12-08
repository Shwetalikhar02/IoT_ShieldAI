import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Boxes, Upload, ClipboardPaste, GitBranch, FileArchive, X } from 'lucide-react'
import { api } from '../api/client'
import { useApi } from '../hooks/useApi'
import { ErrorBox, Spinner } from '../components/ui'
import { useToast } from '../components/Toast'

const MODES = [
  { id: 'sample', label: 'Demo sample', icon: Boxes },
  { id: 'upload', label: 'Upload files / zip', icon: Upload },
  { id: 'paste', label: 'Paste code', icon: ClipboardPaste },
  { id: 'github', label: 'GitHub URL', icon: GitBranch },
]

export default function NewProject() {
  const nav = useNavigate()
  const toast = useToast()
  const { data: samples } = useApi('/api/samples')
  const [mode, setMode] = useState('sample')
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [files, setFiles] = useState([])
  const [code, setCode] = useState('')
  const [filename, setFilename] = useState('main.c')
  const [githubUrl, setGithubUrl] = useState('')
  const [sample, setSample] = useState('mqtt-gateway')
  const [autoScan, setAutoScan] = useState(true)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const [drag, setDrag] = useState(false)

  const submit = async (e) => {
    e.preventDefault()
    setErr(null)
    const fd = new FormData()
    const defaultName = { sample: samples?.samples?.find((s) => s.id === sample)?.name, upload: files[0]?.name.replace(/\.zip$/i, ''), paste: filename, github: githubUrl.split('/').slice(3, 5).join('/') }[mode]
    fd.append('name', name || defaultName || 'Firmware project')
    fd.append('description', description)
    fd.append('autoScan', String(autoScan))
    if (mode === 'sample') fd.append('sample', sample)
    if (mode === 'upload') {
      if (!files.length) return setErr(new Error('Choose at least one file'))
      files.forEach((f) => fd.append('files', f))
    }
    if (mode === 'paste') {
      if (!code.trim()) return setErr(new Error('Paste some C/C++ code'))
      fd.append('code', code)
      fd.append('filename', filename)
    }
    if (mode === 'github') fd.append('githubUrl', githubUrl)
    setBusy(true)
    try {
      const { project } = await api.upload('/api/projects', fd)
      toast(`Project "${project.name}" created: ${project.files.length} files, ${project.loc} LOC${autoScan ? '. Scan started.' : ''}`, 'success')
      nav(`/projects/${project._id}`)
    } catch (e2) {
      setErr(e2)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto max-w-3xl p-8">
      <h1 className="text-2xl font-semibold text-slate-100">New firmware project</h1>
      <p className="text-sm text-slate-500">C/C++ sources (.c .h .cpp .hpp .cc .ino). An optional <code className="text-cyan-300">shieldai.json</code> supplies build flags and test vectors for verification.</p>
      <form onSubmit={submit} className="card mt-6">
        <div className="flex border-b border-slate-800 px-2">
          {MODES.map((m) => (
            <button type="button" key={m.id} onClick={() => setMode(m.id)} className={`tab ${mode === m.id ? 'tab-active' : ''}`}><m.icon className="h-4 w-4" />{m.label}</button>
          ))}
        </div>
        <div className="space-y-5 p-6">
          {mode === 'sample' && (
            <div className="space-y-2">
              {(samples?.samples || []).map((s) => (
                <label key={s.id} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-4 ${sample === s.id ? 'border-cyan-500/60 bg-cyan-500/5' : 'border-slate-800 hover:border-slate-700'}`}>
                  <input type="radio" className="mt-1 accent-cyan-500" checked={sample === s.id} onChange={() => setSample(s.id)} />
                  <div><div className="font-medium text-slate-200">{s.name}</div><div className="text-sm text-slate-500">{s.description}</div></div>
                </label>
              ))}
            </div>
          )}
          {mode === 'upload' && (
            <div>
              <label onDragOver={(e) => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)} onDrop={(e) => { e.preventDefault(); setDrag(false); setFiles([...files, ...e.dataTransfer.files]) }}
                className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-6 py-10 text-center ${drag ? 'border-cyan-400 bg-cyan-500/5' : 'border-slate-700 hover:border-slate-600'}`}>
                <FileArchive className="h-8 w-8 text-slate-500" />
                <div className="text-sm text-slate-300">Drop a <b>.zip</b> of the firmware tree or individual source files</div>
                <div className="text-xs text-slate-500">or click to browse</div>
                <input type="file" multiple className="hidden" accept=".zip,.c,.h,.cpp,.hpp,.cc,.hh,.cxx,.ino,.json" onChange={(e) => setFiles([...files, ...e.target.files])} />
              </label>
              {files.length > 0 && (
                <ul className="mt-3 space-y-1 text-sm">
                  {files.map((f, i) => (
                    <li key={i} className="flex items-center justify-between rounded border border-slate-800 px-3 py-1.5">
                      <span className="mono text-slate-300">{f.name}</span>
                      <span className="flex items-center gap-3 text-xs text-slate-500">{(f.size / 1024).toFixed(1)} KB<button type="button" onClick={() => setFiles(files.filter((_, j) => j !== i))}><X className="h-4 w-4 hover:text-slate-300" /></button></span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {mode === 'paste' && (
            <div className="space-y-3">
              <div><label className="label">File name</label><input className="input mono" value={filename} onChange={(e) => setFilename(e.target.value)} /></div>
              <div><label className="label">Source code</label><textarea className="input mono h-72 text-xs" spellCheck={false} placeholder={'#include <string.h>\nvoid handle(const char *in) {\n    char buf[16];\n    strcpy(buf, in);\n}'} value={code} onChange={(e) => setCode(e.target.value)} /></div>
            </div>
          )}
          {mode === 'github' && (
            <div><label className="label">Public repository URL</label><input className="input mono" placeholder="https://github.com/owner/repo or .../tree/branch" value={githubUrl} onChange={(e) => setGithubUrl(e.target.value)} required />
              <p className="mt-1 text-xs text-slate-500">The server downloads the archive and keeps only C/C++ sources.</p></div>
          )}
          <div className="grid gap-4 border-t border-slate-800 pt-5 sm:grid-cols-2">
            <div><label className="label">Project name</label><input className="input" placeholder="defaults to the source name" value={name} onChange={(e) => setName(e.target.value)} /></div>
            <div><label className="label">Description</label><input className="input" value={description} onChange={(e) => setDescription(e.target.value)} /></div>
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-300"><input type="checkbox" className="accent-cyan-500" checked={autoScan} onChange={(e) => setAutoScan(e.target.checked)} /> Start vulnerability scan right away</label>
          <ErrorBox error={err} />
          <div className="flex justify-end"><button className="btn-primary" disabled={busy}>{busy && <Spinner />} Create project</button></div>
        </div>
      </form>
    </div>
  )
}
