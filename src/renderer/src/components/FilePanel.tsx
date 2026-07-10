import { useCallback, useEffect, useState } from 'react'
import { House, RefreshCw } from 'lucide-react'
import type { TaskRecord, WorkspaceRoot } from '@shared/types'
import { cn } from '@/lib/utils'
import { repoColor } from '@/lib/repoHue'
import { openFileTab } from '../uiStore'
import { OpenInMenu } from './OpenInMenu'
import { PanelSwitch } from './PanelSwitch'

interface Entry {
  name: string
  path: string
  kind: 'dir' | 'file'
  ignored: boolean
  ownerRepoId?: string
  isRepoRoot: boolean
}

/**
 * Orca-style file panel: lazy tree of the workspace with gitignored
 * entries dimmed+italic (⊘) and repo roots carrying their identity hue.
 * The dimming isn't decoration — it is the product's core claim
 * (git can't see these; gris-ade can) made visible.
 *
 * The tree follows the working context: with a task selected it becomes a
 * MULTI-ROOT view — one root node per ready worktree, so every repo the
 * task touches is reachable — toggleable back to the workspace root for
 * the full side-by-side view.
 */
export function FilePanel({
  workspace,
  task
}: {
  workspace: WorkspaceRoot
  task?: TaskRecord
}): React.JSX.Element {
  const [children, setChildren] = useState<Record<string, Entry[]>>({})
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [filter, setFilter] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [openMenu, setOpenMenu] = useState<{ path: string; anchor: DOMRect } | null>(null)
  const [pinWorkspaceRoot, setPinWorkspaceRoot] = useState(false)

  const ready = task?.worktrees.filter((wt) => wt.setupState === 'ready') ?? []
  // nested layout: a worktree living inside another (monorepo spine) is
  // reachable through its parent — only top-level worktrees become roots
  const readyWorktrees = ready.filter(
    (wt) => !ready.some((other) => other.id !== wt.id && wt.path.startsWith(other.path + '/'))
  )
  const pendingWorktrees = (task?.worktrees.length ?? 0) - ready.length
  const taskScoped = readyWorktrees.length > 0 && !pinWorkspaceRoot
  /** the paths whose listings form the top level of the tree */
  const roots = taskScoped ? readyWorktrees.map((wt) => wt.path) : [workspace.path]
  const rootsKey = roots.join('\0')

  const load = useCallback(
    async (path: string): Promise<void> => {
      try {
        const { entries } = await window.gris.invoke('fs:list', { workspaceId: workspace.id, path })
        setChildren((prev) => ({ ...prev, [path]: entries }))
        setError(null)
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      }
    },
    [workspace.id]
  )

  useEffect(() => {
    setChildren({})
    // task view: every worktree root starts open — they are what the user
    // came to see; collapsing stays available per root
    setExpanded(new Set(rootsKey.split('\0')))
    for (const path of rootsKey.split('\0')) void load(path)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rootsKey, load])

  function toggle(entry: Entry): void {
    if (entry.kind !== 'dir') {
      openFileTab(workspace.id, entry.path, repoNameFor(entry.ownerRepoId))
      return
    }
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(entry.path)) {
        next.delete(entry.path)
      } else {
        next.add(entry.path)
        if (!children[entry.path]) void load(entry.path)
      }
      return next
    })
  }

  function repoNameFor(repoId?: string): string | undefined {
    return workspace.repos.find((r) => r.id === repoId)?.name
  }

  function renderLevel(path: string, depth: number): React.JSX.Element[] {
    const entries = children[path] ?? []
    const visible = filter
      ? entries.filter((e) => e.name.toLowerCase().includes(filter.toLowerCase()) || e.kind === 'dir')
      : entries
    return visible.map((entry) => {
      const isOpen = expanded.has(entry.path)
      const ownerName = entry.isRepoRoot ? repoNameFor(entry.ownerRepoId) : undefined
      return (
        <div key={entry.path}>
          <div className="group/row flex items-center">
          <button
            className="group flex w-full min-w-0 flex-1 items-center gap-1.5 rounded px-1 py-[3px] text-left hover:bg-accent"
            style={{ paddingLeft: `${depth * 14 + 6}px` }}
            onClick={() => toggle(entry)}
            onDoubleClick={() => void window.gris.invoke('fs:reveal', { path: entry.path })}
            title={`${entry.path}${entry.ignored ? '\n(gitignored)' : ''}\nclick: ${entry.kind === 'dir' ? 'expand' : 'open in editor'} · double-click: reveal in Finder`}
          >
            {entry.kind === 'dir' ? (
              <span
                className={cn(
                  'w-3 shrink-0 text-center font-mono text-[10px] text-muted-foreground transition-transform',
                  isOpen && 'rotate-90'
                )}
              >
                ›
              </span>
            ) : (
              <span className="w-3 shrink-0" />
            )}
            {entry.isRepoRoot && ownerName ? (
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ background: repoColor(ownerName) }}
              />
            ) : entry.isRepoRoot ? (
              <span className="h-1.5 w-1.5 shrink-0 rounded-full border border-muted-foreground/50" />
            ) : null}
            <span
              className={cn(
                'truncate font-mono text-xs',
                entry.ignored && 'ignored-entry',
                entry.kind === 'dir' && !entry.ignored && 'text-foreground/90'
              )}
            >
              {entry.name}
            </span>
            {entry.ignored && (
              <span className="ml-auto shrink-0 pr-1 text-[10px] text-muted-foreground/50">⊘</span>
            )}
          </button>
          {entry.isRepoRoot && (
            <button
              className="hidden shrink-0 rounded px-1 py-[3px] text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground group-hover/row:inline"
              title="Open this repo in Finder or a configured app"
              onClick={(e) =>
                setOpenMenu({ path: entry.path, anchor: e.currentTarget.getBoundingClientRect() })
              }
            >
              ⋯
            </button>
          )}
          </div>
          {isOpen && renderLevel(entry.path, depth + 1)}
        </div>
      )
    })
  }

  return (
    <aside className="flex w-full flex-col border-l border-border bg-panel/60">
      <div
        className="flex h-11 shrink-0 items-center border-b border-border px-3"
        style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
      >
        {readyWorktrees.length > 0 ? (
          <button
            className="truncate rounded px-1 py-0.5 font-mono text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
            style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
            title={
              taskScoped
                ? `showing the task's worktrees (${readyWorktrees.length} repo(s))\nclick to show the whole workspace`
                : `rooted at the workspace\n${workspace.path}\nclick to focus the task's worktrees`
            }
            onClick={() => setPinWorkspaceRoot((v) => !v)}
          >
            {taskScoped ? (
              <span className="inline-flex items-center gap-1">
                <House size={11} /> {task?.slug}
              </span>
            ) : (
              workspace.name
            )}
          </button>
        ) : (
          <span className="truncate font-mono text-xs text-muted-foreground">{workspace.name}</span>
        )}
        <div className="ml-auto">
          <PanelSwitch />
        </div>
        <button
          className="rounded px-1.5 py-0.5 font-mono text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          title="Refresh"
          onClick={() => {
            setChildren({})
            setExpanded(new Set(roots))
            for (const path of roots) void load(path)
          }}
        >
          <RefreshCw size={12} />
        </button>
      </div>
      <div className="shrink-0 p-2">
        <input
          className="w-full rounded-md border border-input bg-background/60 px-2 py-1 font-mono text-xs placeholder:text-muted-foreground/60"
          placeholder="Find files"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-2">
        {error ? (
          <p className="px-2 py-2 text-xs text-destructive">{error}</p>
        ) : taskScoped ? (
          <>
            {readyWorktrees.map((wt) => {
              const repo = workspace.repos.find((r) => r.id === wt.repoId)
              const name = repo?.name ?? wt.repoId
              const isOpen = expanded.has(wt.path)
              return (
                <div key={wt.id}>
                  <div className="group/row flex items-center">
                    <button
                      className="flex w-full min-w-0 flex-1 items-center gap-1.5 rounded px-1 py-[3px] text-left hover:bg-accent"
                      title={`${wt.path}\n${wt.branch}`}
                      onClick={() => {
                        setExpanded((prev) => {
                          const next = new Set(prev)
                          if (next.has(wt.path)) next.delete(wt.path)
                          else {
                            next.add(wt.path)
                            if (!children[wt.path]) void load(wt.path)
                          }
                          return next
                        })
                      }}
                    >
                      <span
                        className={cn(
                          'w-3 shrink-0 text-center font-mono text-[10px] text-muted-foreground transition-transform',
                          isOpen && 'rotate-90'
                        )}
                      >
                        ›
                      </span>
                      <span
                        className="h-1.5 w-1.5 shrink-0 rounded-full"
                        style={{ background: repoColor(name) }}
                      />
                      <span className="truncate text-xs font-medium">{name}</span>
                      <span className="truncate font-mono text-[10px] text-muted-foreground">
                        {wt.branch}
                      </span>
                    </button>
                    <button
                      className="hidden shrink-0 rounded px-1 py-[3px] text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground group-hover/row:inline"
                      title="Open this worktree in Finder or a configured app"
                      onClick={(e) =>
                        setOpenMenu({ path: wt.path, anchor: e.currentTarget.getBoundingClientRect() })
                      }
                    >
                      ⋯
                    </button>
                  </div>
                  {isOpen &&
                    (children[wt.path] ? (
                      renderLevel(wt.path, 1)
                    ) : (
                      <p className="px-6 py-1 text-xs text-muted-foreground">loading…</p>
                    ))}
                </div>
              )
            })}
            {pendingWorktrees > 0 && (
              <p className="px-2 py-1 text-[11px] text-muted-foreground">
                … {pendingWorktrees} worktree(s) still setting up
              </p>
            )}
          </>
        ) : !children[workspace.path] ? (
          <p className="px-2 py-2 text-xs text-muted-foreground">loading…</p>
        ) : (
          renderLevel(workspace.path, 0)
        )}
      </div>
      {openMenu && (
        <OpenInMenu path={openMenu.path} anchor={openMenu.anchor} onClose={() => setOpenMenu(null)} />
      )}
    </aside>
  )
}
