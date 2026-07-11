import { useEffect, useRef } from 'react'
import { languageFor, monaco } from '@/lib/monacoSetup'

/**
 * Monaco code editor bound to one file. Monarch tokenization gives full
 * syntax highlighting for every bundled language. Cmd+S triggers onSave.
 * Lazy-loaded — shares the Monaco chunk with the diff surface.
 */
export default function MonacoEditor({
  path,
  initialValue,
  onChange,
  onSave
}: {
  path: string
  initialValue: string
  onChange: (value: string) => void
  onSave: () => void
}): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null)
  const saveRef = useRef(onSave)
  const changeRef = useRef(onChange)
  const modelRef = useRef<ReturnType<typeof monaco.editor.createModel> | null>(null)
  saveRef.current = onSave
  changeRef.current = onChange

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const model = monaco.editor.createModel(initialValue, languageFor(path))
    modelRef.current = model
    const editor = monaco.editor.create(el, {
      model,
      theme: 'gris-dark',
      automaticLayout: true,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      fontSize: 13,
      fontFamily: "ui-monospace, 'SF Mono', SFMono-Regular, Menlo, monospace",
      padding: { top: 8 }
    })
    const sub = model.onDidChangeContent(() => changeRef.current(model.getValue()))
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => saveRef.current())
    return () => {
      sub.dispose()
      editor.dispose()
      model.dispose()
      modelRef.current = null
    }
    // The model is created once per mounted tab. Renames update its language
    // below without recreating (and potentially losing) the editor buffer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const model = modelRef.current
    if (model) monaco.editor.setModelLanguage(model, languageFor(path))
  }, [path])

  return <div ref={containerRef} className="h-full min-h-0" />
}
