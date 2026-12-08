import { useEffect, useMemo, useState } from 'react'
import { FileCode2 } from 'lucide-react'
import { useApi } from '../../hooks/useApi'
import { FileTree } from '../../components/FileTree'
import { CodeViewer } from '../../components/CodeViewer'
import { Empty, SeverityBadge } from '../../components/ui'
import { useProject } from './ProjectContext'

export default function FilesTab() {
  const { id, project, findings } = useProject()
  const firstSrc = project.files.find((f) => /\.(c|cpp|cc|ino)$/i.test(f.path))?.path || project.files[0]?.path
  const [sel, setSel] = useState(firstSrc)
  const [version, setVersion] = useState('original')
  useEffect(() => setSel((s) => s || firstSrc), [firstSrc])
  const { data } = useApi(sel ? `/api/projects/${id}/file?path=${encodeURIComponent(sel)}&version=${version}` : null, [findings.length, findings.filter((f) => f.status === 'fixed').length])
  const open = findings.filter((f) => !['fixed', 'false_positive'].includes(f.status))
  const counts = useMemo(() => open.reduce((m, f) => ({ ...m, [f.file]: (m[f.file] || 0) + 1 }), {}), [open])
  const here = findings.filter((f) => f.file === sel)

  if (!project.files.length) return <Empty icon={FileCode2} title="No files" />
  return (
    <div className="flex h-full">
      <div className="w-64 shrink-0 overflow-y-auto border-r border-slate-800 p-2">
        <div className="px-2 py-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Firmware tree</div>
        <FileTree files={project.files} selected={sel} onSelect={setSel} counts={counts} />
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-2">
          <span className="mono text-sm text-slate-300">{sel}</span>
          <div className="flex rounded-lg border border-slate-700 p-0.5 text-xs">
            {['original', 'patched'].map((v) => (
              <button key={v} onClick={() => setVersion(v)} className={`rounded-md px-3 py-1 capitalize ${version === v ? 'bg-slate-700 text-slate-100' : 'text-slate-400'}`}>{v}</button>
            ))}
          </div>
        </div>
        <div className="min-h-0 flex-1">
          <CodeViewer path={`${version}/${sel}`} value={data?.content} highlight={version === 'original' ? here.map((f) => f.line) : []} />
        </div>
        {here.length > 0 && version === 'original' && (
          <div className="max-h-40 overflow-y-auto border-t border-slate-800 text-sm">
            {here.map((f) => (
              <div key={f._id} className="flex items-center gap-3 border-b border-slate-800/60 px-4 py-1.5">
                <span className="mono w-12 text-xs text-slate-500">L{f.line}</span><SeverityBadge severity={f.severity} />
                <span className="text-xs text-slate-400">{f.cwe}</span><span className="truncate text-slate-300">{f.title}</span>
                <span className={`ml-auto text-xs ${f.status === 'fixed' ? 'text-emerald-400' : 'text-slate-500'}`}>{f.status.replace('_', ' ')}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
