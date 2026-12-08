// Bundle Monaco locally (no CDN) so the demo works offline.
import { loader } from '@monaco-editor/react'
import * as monaco from 'monaco-editor/editor/editor.api'
import 'monaco-editor/languages/definitions/cpp/register'
import 'monaco-editor/languages/definitions/markdown/register'
import EditorWorker from 'monaco-editor/editor/editor.worker?worker'

self.MonacoEnvironment = { getWorker: () => new EditorWorker() }

monaco.editor.defineTheme('shield-dark', {
  base: 'vs-dark',
  inherit: true,
  rules: [],
  colors: {
    'editor.background': '#070b14',
    'editorGutter.background': '#070b14',
    'editor.lineHighlightBackground': '#0f172a',
    'diffEditor.insertedTextBackground': '#10b98126',
    'diffEditor.removedTextBackground': '#ef444426',
    'diffEditor.insertedLineBackground': '#10b98114',
    'diffEditor.removedLineBackground': '#ef444414',
  },
})
loader.config({ monaco })
export { monaco }
