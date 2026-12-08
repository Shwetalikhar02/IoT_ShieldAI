import { useEffect, useRef } from 'react'
import Editor, { DiffEditor } from '@monaco-editor/react'
import '../lib/monaco'
import { PageLoader } from './ui'

const langOf = (p = '') => (/\.(c|h)$/i.test(p) ? 'c' : /\.(cpp|cc|cxx|hpp|hh|ino)$/i.test(p) ? 'cpp' : /\.md$/i.test(p) ? 'markdown' : /\.json$/i.test(p) ? 'json' : 'plaintext')
const opts = { readOnly: true, minimap: { enabled: false }, fontSize: 13, fontFamily: 'JetBrains Mono, Menlo, monospace', scrollBeyondLastLine: false, renderLineHighlight: 'none', glyphMargin: true, automaticLayout: true }

/** Read-only code viewer that highlights and reveals `highlight` lines (1-based). */
export function CodeViewer({ path, value, highlight = [], focusLine, height = '100%' }) {
  const ed = useRef(null)
  const deco = useRef(null)
  const apply = () => {
    const e = ed.current
    if (!e) return
    deco.current?.clear()
    deco.current = e.createDecorationsCollection(highlight.filter(Boolean).map((l) => ({ range: { startLineNumber: l, startColumn: 1, endLineNumber: l, endColumn: 1 }, options: { isWholeLine: true, className: 'monaco-hl-line', glyphMarginClassName: 'monaco-hl-glyph' } })))
    if (focusLine) e.revealLineInCenter(focusLine)
  }
  useEffect(apply, [highlight.join(','), focusLine, value])
  return (
    <Editor height={height} path={path} language={langOf(path)} value={value ?? ''} theme="shield-dark" options={opts} loading={<PageLoader text="Loading editor..." />}
      onMount={(e) => { ed.current = e; apply() }} />
  )
}

/** Side-by-side diff: original (left) vs patched (right). */
export function DiffView({ path, original, modified, modelKey = "", height = "100%" }) {
  return (
    <DiffEditor keepCurrentOriginalModel keepCurrentModifiedModel originalModelPath={`a/${modelKey}/${path}`} modifiedModelPath={`b/${modelKey}/${path}`} height={height} language={langOf(path)} original={original ?? ''} modified={modified ?? ''} theme="shield-dark" loading={<PageLoader text="Loading diff..." />}
      options={{ ...opts, renderSideBySide: true, enableSplitViewResizing: true, renderOverviewRuler: false, originalEditable: false }} />
  )
}
