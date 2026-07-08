import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import { marked } from 'marked'
import { cn } from '@/lib/utils'
import { setEditorDirty } from '../uiStore'

const MonacoEditor = lazy(() => import('./MonacoEditor'))

/**
 * IDE-style file tab: Monaco with syntax highlighting, Cmd+S save, and a
 * code/view toggle for markdown files (rendered via marked).
 */
export function EditorTab({ path }: { path: string }): React.JSX.Element {
  const [initial, setInitial] = useState<string | null>(null)
  const [binary, setBinary] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [savedAt, setSavedAt] = useState<string | null>(null)
  const isMarkdown = path.toLowerCase().endsWith('.md')
  const [mode, setMode] = useState<'code' | 'view'>(isMarkdown ? 'view' : 'code')
  const valueRef = useRef('')
  const dirtyRef = useRef(false)
  // re-render the markdown view when switching modes
  const [viewVersion, setViewVersion] = useState(0)

  useEffect(() => {
    void window.gris
      .invoke('fs:read', { path })
      .then(({ content, binary }) => {
        valueRef.current = content
        setBinary(binary)
        setInitial(content)
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
  }, [path])

  const save = useCallback(async (): Promise<void> => {
    if (!dirtyRef.current) return
    setSaving(true)
    setError(null)
    try {
      await window.gris.invoke('fs:write', { path, content: valueRef.current })
      dirtyRef.current = false
      setEditorDirty(path, false)
      setSavedAt(new Date().toLocaleTimeString())
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }, [path])

  if (error && initial === null) {
    return <p className="p-4 text-xs text-destructive">{error}</p>
  }
  if (binary) {
    return <p className="p-4 text-xs text-muted-foreground">Binary file — no editor.</p>
  }
  if (initial === null) {
    return <p className="p-4 text-xs text-muted-foreground">loading…</p>
  }

  return (
    <div className="flex h-full flex-col bg-term">
      <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border px-3">
        <span className="truncate font-mono text-[11px] text-muted-foreground" title={path}>
          {path}
        </span>
        <span className="ml-auto flex items-center gap-2">
          {error && <span className="text-[11px] text-destructive">{error}</span>}
          {savedAt && !error && (
            <span className="text-[11px] text-muted-foreground">saved {savedAt}</span>
          )}
          {isMarkdown && (
            <span className="flex overflow-hidden rounded-md border border-border">
              {(['code', 'view'] as const).map((m) => (
                <button
                  key={m}
                  className={cn(
                    'px-2 py-0.5 font-mono text-[11px]',
                    mode === m
                      ? 'bg-accent text-foreground'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                  onClick={() => {
                    setMode(m)
                    if (m === 'view') setViewVersion((v) => v + 1)
                  }}
                >
                  {m}
                </button>
              ))}
            </span>
          )}
          <button
            className="rounded-md border border-border px-2 py-0.5 font-mono text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
            disabled={saving}
            onClick={() => void save()}
            title="⌘S"
          >
            {saving ? 'saving…' : 'save'}
          </button>
        </span>
      </div>

      <div className="min-h-0 flex-1">
        {mode === 'view' && isMarkdown ? (
          <div
            key={viewVersion}
            className="md-view h-full overflow-y-auto px-8 py-6"
            // marked renders LOCAL workspace files; remote scripts are CSP-blocked
            dangerouslySetInnerHTML={{ __html: marked.parse(valueRef.current) as string }}
          />
        ) : (
          <Suspense fallback={<p className="p-4 text-xs text-muted-foreground">loading editor…</p>}>
            <MonacoEditor
              path={path}
              initialValue={initial}
              onChange={(value) => {
                valueRef.current = value
                if (!dirtyRef.current) {
                  dirtyRef.current = true
                  setEditorDirty(path, true)
                }
              }}
              onSave={() => void save()}
            />
          </Suspense>
        )}
      </div>
    </div>
  )
}
