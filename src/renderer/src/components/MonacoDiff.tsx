import { useEffect, useRef } from 'react'
import { languageFor, monaco } from '@/lib/monacoSetup'

/** Monaco diff editor — loaded lazily as its own chunk so app startup
 *  never pays Monaco's bundle cost. */
export default function MonacoDiff({
  path,
  before,
  after,
  wordWrap = false
}: {
  path: string
  before: string
  after: string
  /** wrap long lines instead of clipping them behind a horizontal scrollbar */
  wordWrap?: boolean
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
      theme: 'gris-dark',
      hideUnchangedRegions: { enabled: true },
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      renderMarginRevertIcon: false,
      wordWrap: wordWrap ? 'on' : 'off',
      fontSize: 12,
      fontFamily: "ui-monospace, 'SF Mono', SFMono-Regular, Menlo, monospace"
    })
    editor.setModel({ original, modified })
    return () => {
      editor.dispose()
      original.dispose()
      modified.dispose()
    }
  }, [path, before, after, wordWrap])

  return <div ref={containerRef} className="h-full min-h-0" />
}
