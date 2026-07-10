import { useCallback, useEffect, useState } from 'react'
import { FilePlus2, FolderPlus, House, RefreshCw } from 'lucide-react'
import type { TaskRecord, WorkspaceRoot } from '@shared/types'
import { cn } from '@/lib/utils'
import { creationParentPath, type ExplorerSelection } from '@/lib/fileExplorer'
import { repoColor } from '@/lib/repoHue'
import { openFileTab } from '../uiStore'
import { FileEntryIcon } from './FileEntryIcon'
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

interface SelectedEntry extends ExplorerSelection {
  ownerRepoId?: string
}

interface CreationState {
  parentPath: string
  kind: 'file' | 'dir'
  name: string
  error?: string
  busy: boolean
}

interface FileMenuState {
  path: string
  kind: 'file' | 'dir'
  parentPath?: string
  ownerRepoId?: string
  anchor: DOMRect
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
  const [openMenu, setOpenMenu] = useState<FileMenuState | null>(null)
  const [selected, setSelected] = useState<SelectedEntry | null>(null)
  const [creation, setCreation] = useState<CreationState | null>(null)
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
    setSelected(null)
    setCreation(null)
    setOpenMenu(null)
    // task view: every worktree root starts open — they are what the user
    // came to see; collapsing stays available per root
    setExpanded(new Set(rootsKey.split('\0')))
    for (const path of rootsKey.split('\0')) void load(path)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rootsKey, load])

  function toggleDirectory(path: string): void {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(path)) next.delete(path)
      else {
        next.add(path)
        if (!children[path]) void load(path)
      }
      return next
    })
  }

  function toggle(entry: Entry): void {
    if (entry.kind !== 'dir') {
      openFileTab(workspace.id, entry.path, repoNameFor(entry.ownerRepoId))
      return
    }
    toggleDirectory(entry.path)
  }

  function repoNameFor(repoId?: string): string | undefined {
    return workspace.repos.find((r) => r.id === repoId)?.name
  }

  function beginCreate(parentPath: string, kind: 'file' | 'dir'): void {
    setOpenMenu(null)
    setFilter('')
    setExpanded((prev) => new Set(prev).add(parentPath))
    if (!children[parentPath]) void load(parentPath)
    setCreation({ parentPath, kind, name: '', busy: false })
  }

  async function submitCreation(): Promise<void> {
    if (!creation || creation.busy) return
    const name = creation.name.trim()
    if (!name) {
      setCreation({ ...creation, error: 'Enter a name' })
      return
    }
    setCreation({ ...creation, name, error: undefined, busy: true })
    try {
      const created = await window.gris.invoke('fs:create', {
        workspaceId: workspace.id,
        parentPath: creation.parentPath,
        name,
        kind: creation.kind
      })
      setSelected({ path: created.path, kind: created.kind, parentPath: creation.parentPath })
      if (created.kind === 'dir') {
        setChildren((prev) => ({ ...prev, [created.path]: [] }))
        setExpanded((prev) => new Set(prev).add(created.path))
      } else {
        openFileTab(workspace.id, created.path)
      }
      setCreation(null)
      await load(creation.parentPath)
    } catch (cause) {
      setCreation((current) =>
        current
          ? {
              ...current,
              busy: false,
              error: cause instanceof Error ? cause.message : String(cause)
            }
          : null
      )
    }
  }

  function renderCreator(depth: number): React.JSX.Element | null {
    if (!creation) return null
    return (
      <div style={{ paddingLeft: `${depth * 14 + 22}px` }} className="py-0.5 pr-1">
        <div className="flex min-w-0 items-center gap-1.5 rounded-md border border-primary/35 bg-background/80 px-1.5 py-1 shadow-sm">
          <FileEntryIcon name={creation.name} kind={creation.kind} className="h-3.5 w-3.5" />
          <input
            autoFocus
            className="min-w-0 flex-1 bg-transparent font-mono text-xs outline-none placeholder:text-muted-foreground/50"
            aria-label={creation.kind === 'dir' ? 'New folder name' : 'New file name'}
            placeholder={creation.kind === 'dir' ? 'folder name' : 'file name'}
            value={creation.name}
            disabled={creation.busy}
            onChange={(event) =>
              setCreation((current) =>
                current ? { ...current, name: event.target.value, error: undefined } : null
              )
            }
            onKeyDown={(event) => {
              if (event.key === 'Enter') void submitCreation()
              if (event.key === 'Escape') setCreation(null)
            }}
          />
        </div>
        {creation.error && (
          <p className="px-1.5 pt-1 text-[10px] text-destructive">{creation.error}</p>
        )}
      </div>
    )
  }

  function showContextMenu(event: React.MouseEvent, target: SelectedEntry): void {
    event.preventDefault()
    event.stopPropagation()
    setSelected(target)
    setOpenMenu({
      ...target,
      anchor: new DOMRect(event.clientX, event.clientY, 0, 0)
    })
  }

  function renderLevel(path: string, depth: number): React.JSX.Element {
    const entries = children[path] ?? []
    const visible = filter
      ? entries.filter((e) => e.name.toLowerCase().includes(filter.toLowerCase()) || e.kind === 'dir')
      : entries
    return (
      <>
        {creation?.parentPath === path && renderCreator(depth)}
        {visible.map((entry) => {
          const isOpen = expanded.has(entry.path)
          const ownerName = entry.isRepoRoot ? repoNameFor(entry.ownerRepoId) : undefined
          const selection: SelectedEntry = {
            path: entry.path,
            kind: entry.kind,
            parentPath: path,
            ownerRepoId: entry.ownerRepoId
          }
          const isSelected = selected?.path === entry.path
          return (
            <div key={entry.path}>
              <div className="group/row flex items-center">
                <button
                  className={cn(
                    'group flex w-full min-w-0 flex-1 items-center gap-1.5 rounded px-1 py-[3px] text-left hover:bg-accent',
                    isSelected && 'bg-accent/70'
                  )}
                  style={{ paddingLeft: `${depth * 14 + 6}px` }}
                  onClick={() => {
                    setSelected(selection)
                    toggle(entry)
                  }}
                  onContextMenu={(event) => showContextMenu(event, selection)}
                  onDoubleClick={() => void window.gris.invoke('fs:reveal', { path: entry.path })}
                  title={`${entry.path}${entry.ignored ? '\n(gitignored)' : ''}\nclick: ${entry.kind === 'dir' ? 'expand' : 'open in editor'} · right-click: actions · double-click: reveal in Finder`}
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
                  <FileEntryIcon name={entry.name} kind={entry.kind} open={isOpen} />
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
                    <span className="ml-auto shrink-0 pr-1 text-[10px] text-muted-foreground/50">
                      ⊘
                    </span>
                  )}
                </button>
                {entry.isRepoRoot && (
                  <button
                    className="hidden shrink-0 rounded px-1 py-[3px] text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground group-hover/row:inline"
                    title="File and app actions"
                    onClick={(event) => {
                      event.stopPropagation()
                      setSelected(selection)
                      setOpenMenu({
                        ...selection,
                        anchor: event.currentTarget.getBoundingClientRect()
                      })
                    }}
                  >
                    ⋯
                  </button>
                )}
              </div>
              {isOpen && renderLevel(entry.path, depth + 1)}
            </div>
          )
        })}
      </>
    )
  }

  const toolbarParent = creationParentPath(selected, roots[0])
  const menuParent = openMenu
    ? openMenu.kind === 'dir'
      ? openMenu.path
      : (openMenu.parentPath ?? roots[0])
    : roots[0]
  const menuRow =
    'flex w-full items-center gap-2 rounded px-2 py-1 text-left text-[11px] hover:bg-accent'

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
          className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          title={`New file in ${toolbarParent}`}
          onClick={() => beginCreate(toolbarParent, 'file')}
        >
          <FilePlus2 size={13} />
        </button>
        <button
          className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          title={`New folder in ${toolbarParent}`}
          onClick={() => beginCreate(toolbarParent, 'dir')}
        >
          <FolderPlus size={13} />
        </button>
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
      <div
        className="min-h-0 flex-1 overflow-y-auto px-1 pb-2"
        onContextMenu={(event) => {
          if (event.target !== event.currentTarget) return
          showContextMenu(event, { path: roots[0], kind: 'dir' })
        }}
      >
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
                      className={cn(
                        'flex w-full min-w-0 flex-1 items-center gap-1.5 rounded px-1 py-[3px] text-left hover:bg-accent',
                        selected?.path === wt.path && 'bg-accent/70'
                      )}
                      title={`${wt.path}\n${wt.branch}\nright-click: actions`}
                      onClick={() => {
                        setSelected({ path: wt.path, kind: 'dir', ownerRepoId: wt.repoId })
                        toggleDirectory(wt.path)
                      }}
                      onContextMenu={(event) =>
                        showContextMenu(event, {
                          path: wt.path,
                          kind: 'dir',
                          ownerRepoId: wt.repoId
                        })
                      }
                    >
                      <span
                        className={cn(
                          'w-3 shrink-0 text-center font-mono text-[10px] text-muted-foreground transition-transform',
                          isOpen && 'rotate-90'
                        )}
                      >
                        ›
                      </span>
                      <FileEntryIcon name={name} kind="dir" open={isOpen} />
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
                      title="File and app actions"
                      onClick={(event) => {
                        event.stopPropagation()
                        const target = {
                          path: wt.path,
                          kind: 'dir' as const,
                          ownerRepoId: wt.repoId
                        }
                        setSelected(target)
                        setOpenMenu({
                          ...target,
                          anchor: event.currentTarget.getBoundingClientRect()
                        })
                      }}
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
        <OpenInMenu
          path={openMenu.path}
          anchor={openMenu.anchor}
          onClose={() => setOpenMenu(null)}
          leadingActions={
            <>
              {openMenu.kind === 'file' ? (
                <button
                  className={menuRow}
                  onClick={() => {
                    openFileTab(
                      workspace.id,
                      openMenu.path,
                      repoNameFor(openMenu.ownerRepoId)
                    )
                    setOpenMenu(null)
                  }}
                >
                  Open in editor
                </button>
              ) : (
                <button
                  className={menuRow}
                  onClick={() => {
                    toggleDirectory(openMenu.path)
                    setOpenMenu(null)
                  }}
                >
                  {expanded.has(openMenu.path) ? 'Collapse folder' : 'Expand folder'}
                </button>
              )}
              <div className="my-1 border-t border-border" />
              <button className={menuRow} onClick={() => beginCreate(menuParent, 'file')}>
                <FilePlus2 size={12} /> New File…
              </button>
              <button className={menuRow} onClick={() => beginCreate(menuParent, 'dir')}>
                <FolderPlus size={12} /> New Folder…
              </button>
              <div className="my-1 border-t border-border" />
            </>
          }
        />
      )}
    </aside>
  )
}
