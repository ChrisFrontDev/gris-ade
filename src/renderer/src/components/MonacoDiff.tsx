import { useEffect, useRef } from 'react'
import * as monaco from 'monaco-editor'
import editorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker'

// diff rendering only needs the base editor worker — no language services
self.MonacoEnvironment = {
  getWorker: () => new editorWorker()
}

const LANGUAGE_BY_EXT: Record<string, string> = {
  ts: 'typescript',
  tsx: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  json: 'json',
  css: 'css',
  html: 'html',
  md: 'markdown',
  yml: 'yaml',
  yaml: 'yaml',
  py: 'python',
  rb: 'ruby',
  go: 'go',
  rs: 'rust',
  sh: 'shell',
  sql: 'sql'
}

function languageFor(path: string): string {
  const ext = path.split('.').pop() ?? ''
  return LANGUAGE_BY_EXT[ext] ?? 'plaintext'
}

/** Monaco diff editor — loaded lazily as its own chunk so app startup
 *  never pays Monaco's bundle cost. */
export default function MonacoDiff({
  path,
  before,
  after
}: {
  path: string
  before: string
  after: string
}): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const language = languageFor(path)
    const original = monaco.editor.createModel(before, language)
    const modified = monaco.editor.createModel(after, language)
    const editor = monaco.editor.createDiffEditor(el, {
      readOnly: true,
      renderSideBySide: true,
      automaticLayout: true,
      theme: 'vs-dark',
      hideUnchangedRegions: { enabled: true },
      minimap: { enabled: false },
      scrollBeyondLastLine: false
    })
    editor.setModel({ original, modified })
    return () => {
      editor.dispose()
      original.dispose()
      modified.dispose()
    }
  }, [path, before, after])

  return <div ref={containerRef} className="h-full min-h-0" />
}
