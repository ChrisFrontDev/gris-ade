import { useEffect, useRef, useState } from 'react'
import type { GitBranchEntry, GitTarget } from '@shared/types'
import { cn } from '@/lib/utils'

export type BranchPickMode = 'set' | 'once'

/**
 * Popover for choosing a ref. Lists local branches from git:branches with a
 * free-text row for anything else (tags, origin/*, SHAs) — ref validation
 * stays in the main process, so a bad free-text ref surfaces as an inline
 * error from onPick rather than being second-guessed here.
 *
 * `allowOnce` adds a second action per row ("once") for view-only
 * comparisons; plain click always means "set".
 */
export function BranchPicker({
  target,
  current,
  anchor,
  allowOnce = false,
  viewOnly = false,
  includeRemotes = false,
  onPick,
  onClose
}: {
  target: GitTarget
  /** the currently effective ref — highlighted in the list */
  current: string
  /** trigger rect; the popover renders fixed just below it */
  anchor: DOMRect
  allowOnce?: boolean
  /** Comparison-only mode for Primary, whose configured base is not mutated here. */
  viewOnly?: boolean
  /** also list remote-tracking branches (origin/*), shown first */
  includeRemotes?: boolean
  /** may throw (e.g. unknown ref) — the error is shown inline */
  onPick: (ref: string, mode: BranchPickMode) => Promise<void>
  onClose: () => void
}): React.JSX.Element {
  const [branches, setBranches] = useState<GitBranchEntry[] | null>(null)
  const [filter, setFilter] = useState('')
  const [freeText, setFreeText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const filterRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    filterRef.current?.focus()
    void window.gris
      .invoke('git:branches', { ...target, includeRemotes })
      .then(({ branches }) => setBranches(branches))
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
    // target identity is stable for the popover's lifetime
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function pick(ref: string, mode: BranchPickMode): Promise<void> {
    const value = ref.trim()
    if (value === '' || busy) return
    setBusy(true)
    setError(null)
    try {
      await onPick(value, mode)
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  const matching = branches?.filter((b) => b.name.includes(filter)) ?? []
  // when remotes are requested they are the primary pick targets — list them first
  const visible = includeRemotes
    ? [...matching.filter((b) => b.isRemote), ...matching.filter((b) => !b.isRemote)]
    : matching
  const left = Math.max(8, Math.min(anchor.left, window.innerWidth - 296))
  const top = Math.min(anchor.bottom + 4, window.innerHeight - 320)

  const rowActions = (ref: string): React.JSX.Element =>
    viewOnly ? (
      <span className="ml-auto shrink-0 text-[9px] text-muted-foreground">compare</span>
    ) : allowOnce ? (
      <span className="ml-auto hidden shrink-0 gap-1 group-hover/row:flex">
        <button
          className="rounded border border-border px-1 py-0.5 text-[9px] text-muted-foreground hover:bg-accent hover:text-foreground"
          title="Compare against this ref once — does not change the recorded base"
          disabled={busy}
          onClick={(e) => {
            e.stopPropagation()
            void pick(ref, 'once')
          }}
        >
          once
        </button>
        <button
          className="rounded border border-border px-1 py-0.5 text-[9px] text-muted-foreground hover:bg-accent hover:text-foreground"
          title="Set as the worktree's recorded base ref"
          disabled={busy}
          onClick={(e) => {
            e.stopPropagation()
            void pick(ref, 'set')
          }}
        >
          set
        </button>
      </span>
    ) : (
      <span className="ml-auto" />
    )

  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} />
      <div
        className="fixed z-50 flex w-72 flex-col rounded-md border border-border bg-panel shadow-lg"
        style={{ top, left }}
      >
        <input
          ref={filterRef}
          className="m-1.5 rounded border border-input bg-background/60 px-1.5 py-1 font-mono text-[11px]"
          placeholder="filter branches…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onClose()
            if (e.key === 'Enter' && visible.length === 1 && (!allowOnce || viewOnly)) {
              void pick(visible[0].name, viewOnly ? 'once' : 'set')
            }
          }}
        />
        {error && (
          <p className="mx-1.5 mb-1 rounded bg-destructive/10 px-1.5 py-1 text-[10px] text-destructive">
            {error}
          </p>
        )}
        <ul className="max-h-52 overflow-y-auto px-1 pb-1">
          {branches === null ? (
            <li className="px-1.5 py-1 text-[11px] text-muted-foreground">Loading branches…</li>
          ) : visible.length === 0 ? (
            <li className="px-1.5 py-1 text-[11px] text-muted-foreground">No matching branches.</li>
          ) : (
            visible.map((b) => (
              <li key={b.name}>
                <button
                  className={cn(
                    'group/row flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left font-mono text-[11px] hover:bg-accent',
                    b.name === current && 'bg-accent/60'
                  )}
                  disabled={busy}
                  onClick={() => {
                    if (viewOnly) void pick(b.name, 'once')
                    else if (!allowOnce) void pick(b.name, 'set')
                  }}
                >
                  <span className="truncate">{b.name}</span>
                  {b.isRemote && (
                    <span className="shrink-0 text-[9px] text-muted-foreground">remote</span>
                  )}
                  {b.isHead && <span className="shrink-0 text-[9px] text-primary">HEAD</span>}
                  {b.name === current && (
                    <span className="shrink-0 text-[9px] text-muted-foreground">current</span>
                  )}
                  {rowActions(b.name)}
                </button>
              </li>
            ))
          )}
        </ul>
        <div className="flex items-center gap-1 border-t border-border p-1.5">
          <input
            className="min-w-0 flex-1 rounded border border-input bg-background/60 px-1.5 py-1 font-mono text-[10px]"
            placeholder="tag, origin/branch or SHA…"
            value={freeText}
            onChange={(e) => setFreeText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose()
              if (e.key === 'Enter' && (!allowOnce || viewOnly)) {
                void pick(freeText, viewOnly ? 'once' : 'set')
              }
            }}
          />
          {allowOnce && !viewOnly && (
            <button
              className="shrink-0 rounded border border-border px-1.5 py-1 text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
              disabled={busy || freeText.trim() === ''}
              onClick={() => void pick(freeText, 'once')}
            >
              once
            </button>
          )}
          <button
            className="shrink-0 rounded border border-border px-1.5 py-1 text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
            disabled={busy || freeText.trim() === ''}
            onClick={() => void pick(freeText, viewOnly ? 'once' : 'set')}
          >
            {viewOnly ? 'compare' : 'set'}
          </button>
        </div>
      </div>
    </>
  )
}
