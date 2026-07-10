import { useState, type ReactNode } from 'react'
import type { OpenTarget } from '@shared/types'
import { useAppState } from '../store'

/** Renderer-only seeds shown when the list is empty — never persisted defaults. */
const SUGGESTIONS: Array<Omit<OpenTarget, 'id'>> = [
  { label: 'VS Code', appName: 'Visual Studio Code' },
  { label: 'Cursor', appName: 'Cursor' },
  { label: 'iTerm', appName: 'iTerm' }
]

/**
 * "Open in…" popover: Reveal in Finder plus the user's configured apps
 * (launched via `open -a`). The list is managed inline ("Edit apps…") —
 * no separate settings screen. Launch failures (app not found, path gone)
 * come back classified and render inline so the menu stays open.
 */
export function OpenInMenu({
  path,
  anchor,
  onClose,
  leadingActions,
  trailingActions
}: {
  path: string
  /** trigger rect; the popover renders fixed just below it */
  anchor: DOMRect
  onClose: () => void
  /** Context-specific actions shown before the generic file/app actions. */
  leadingActions?: ReactNode
  /** Context-specific actions shown after a divider at the bottom. */
  trailingActions?: ReactNode
}): React.JSX.Element {
  const state = useAppState()
  const targets = state?.openTargets ?? []
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [newLabel, setNewLabel] = useState('')
  const [newApp, setNewApp] = useState('')

  async function launch(appName: string): Promise<void> {
    setError(null)
    const result = await window.gris.invoke('os:openIn', { path, appName })
    if (result.ok) onClose()
    else setError(result.message)
  }

  async function saveTargets(next: OpenTarget[]): Promise<void> {
    await window.gris.invoke('os:setOpenTargets', { targets: next })
  }

  async function addTarget(label: string, appName: string): Promise<void> {
    if (label.trim() === '' || appName.trim() === '') return
    await saveTargets([
      ...targets,
      { id: crypto.randomUUID(), label: label.trim(), appName: appName.trim() }
    ])
    setNewLabel('')
    setNewApp('')
  }

  const suggestions = SUGGESTIONS.filter(
    (s) => !targets.some((t) => t.appName === s.appName)
  )
  const left = Math.max(8, Math.min(anchor.left, window.innerWidth - 264))
  const estimatedHeight = leadingActions || trailingActions ? 420 : 300
  const top = Math.max(8, Math.min(anchor.bottom + 4, window.innerHeight - estimatedHeight))
  const row =
    'flex w-full items-center gap-2 rounded px-2 py-1 text-left text-[11px] hover:bg-accent'

  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} />
      <div
        className="fixed z-50 w-60 rounded-md border border-border bg-panel p-1 shadow-lg"
        style={{ top, left }}
        role="dialog"
        aria-label="Open and file actions"
      >
        <p className="truncate px-2 py-1 font-mono text-[9px] text-muted-foreground" title={path}>
          {path}
        </p>
        {leadingActions}
        <button className={row} onClick={() => {
          void window.gris.invoke('fs:reveal', { path })
          onClose()
        }}>
          Reveal in Finder
        </button>
        <div className="my-1 border-t border-border" />
        {error && (
          <p className="mx-1 mb-1 rounded bg-destructive/10 px-1.5 py-1 text-[10px] text-destructive">
            {error}
          </p>
        )}
        {targets.map((t) => (
          <div key={t.id} className="flex items-center">
            {editing ? (
              <>
                <span className="min-w-0 flex-1 truncate px-2 py-1 text-[11px]">
                  {t.label}
                  <span className="ml-1.5 font-mono text-[9px] text-muted-foreground">
                    {t.appName}
                  </span>
                </span>
                <button
                  className="mr-1 shrink-0 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-destructive/20 hover:text-destructive"
                  title={`Remove ${t.label}`}
                  onClick={() => void saveTargets(targets.filter((x) => x.id !== t.id))}
                >
                  ×
                </button>
              </>
            ) : (
              <button className={row} onClick={() => void launch(t.appName)}>
                Open in {t.label}
              </button>
            )}
          </div>
        ))}
        {targets.length === 0 && !editing && (
          <p className="px-2 py-1 text-[10px] text-muted-foreground">
            No apps yet — add VS Code, Cursor, iTerm…
          </p>
        )}
        {(editing || targets.length === 0) && suggestions.length > 0 && (
          <div className="flex flex-wrap gap-1 px-2 py-1">
            {suggestions.map((s) => (
              <button
                key={s.appName}
                className="rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground"
                title={`Add ${s.label} (open -a "${s.appName}")`}
                onClick={() => void addTarget(s.label, s.appName)}
              >
                + {s.label}
              </button>
            ))}
          </div>
        )}
        {editing && (
          <div className="flex items-center gap-1 px-1 py-1">
            <input
              className="w-16 rounded border border-input bg-background/60 px-1.5 py-1 text-[10px]"
              placeholder="label"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
            />
            <input
              className="min-w-0 flex-1 rounded border border-input bg-background/60 px-1.5 py-1 text-[10px]"
              placeholder="app name (open -a …)"
              value={newApp}
              onChange={(e) => setNewApp(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void addTarget(newLabel, newApp)
              }}
            />
            <button
              className="shrink-0 rounded border border-border px-1.5 py-1 text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
              disabled={newLabel.trim() === '' || newApp.trim() === ''}
              onClick={() => void addTarget(newLabel, newApp)}
            >
              add
            </button>
          </div>
        )}
        <div className="my-1 border-t border-border" />
        <button className={row} onClick={() => setEditing((e) => !e)}>
          {editing ? 'Done' : 'Edit apps…'}
        </button>
        {trailingActions && (
          <>
            <div className="my-1 border-t border-border" />
            {trailingActions}
          </>
        )}
      </div>
    </>
  )
}
