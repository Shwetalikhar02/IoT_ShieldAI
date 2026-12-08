import { useMemo, useState } from 'react'
import { ChevronRight, FileCode2, FileJson, FileText, Folder, FolderOpen } from 'lucide-react'

function build(files) {
  const root = { name: '', children: {}, files: [] }
  for (const f of files) {
    const parts = f.path.split('/')
    let node = root
    for (const p of parts.slice(0, -1)) node = node.children[p] ||= { name: p, children: {}, files: [] }
    node.files.push(f)
  }
  return root
}

const iconFor = (p) => (/\.json$/.test(p) ? FileJson : /\.(c|h|cpp|hpp|cc|ino)$/i.test(p) ? FileCode2 : FileText)

function Node({ node, depth, selected, onSelect, counts }) {
  const [open, setOpen] = useState(true)
  return (
    <div>
      {node.name && (
        <button onClick={() => setOpen(!open)} className="flex w-full items-center gap-1 rounded px-1.5 py-1 text-left text-sm text-slate-300 hover:bg-slate-800/60" style={{ paddingLeft: depth * 12 }}>
          <ChevronRight className={`h-3.5 w-3.5 text-slate-500 transition ${open ? 'rotate-90' : ''}`} />
          {open ? <FolderOpen className="h-4 w-4 text-cyan-500/80" /> : <Folder className="h-4 w-4 text-cyan-500/80" />}
          {node.name}
        </button>
      )}
      {open && (
        <>
          {Object.values(node.children).sort((a, b) => a.name.localeCompare(b.name)).map((c) => <Node key={c.name} node={c} depth={depth + 1} selected={selected} onSelect={onSelect} counts={counts} />)}
          {node.files.map((f) => {
            const I = iconFor(f.path)
            const n = counts?.[f.path]
            return (
              <button key={f.path} onClick={() => onSelect(f.path)} className={`flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left text-sm ${selected === f.path ? 'bg-cyan-500/10 text-cyan-200' : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'}`} style={{ paddingLeft: depth * 12 + 20 }}>
                <I className="h-4 w-4 shrink-0" />
                <span className="truncate">{f.path.split('/').pop()}</span>
                {n ? <span className="ml-auto rounded bg-red-500/20 px-1.5 text-[10px] font-semibold text-red-300">{n}</span> : <span className="ml-auto text-[10px] text-slate-600">{f.loc || ''}</span>}
              </button>
            )
          })}
        </>
      )}
    </div>
  )
}

export function FileTree({ files, selected, onSelect, counts }) {
  const tree = useMemo(() => build(files || []), [files])
  return <Node node={tree} depth={0} selected={selected} onSelect={onSelect} counts={counts} />
}
