import { useCallback, useEffect, useState } from 'react'
import {
  ClipboardPaste,
  Copy,
  FilePlus2,
  FolderPlus,
  House,
  Pencil,
  RefreshCw,
  Trash2,
  X
} from 'lucide-react'
import type { TaskRecord, WorkspaceRoot } from '@shared/types'
import { cn } from '@/lib/utils'
import {
  creationParentPath,
  explorerClipboardShortcut,
  pathIsWithin,
  remapRenamedPath,
  type ExplorerSelection
} from '@/lib/fileExplorer'
import { repoColor } from '@/lib/repoHue'
import {
  clearFileClipboardForPath,
  closeEditorTabsForPath,
  editorTabsForPath,
  openFileTab,
  remapFileClipboard,
  renameEditorPaths,
  setFileClipboard,
  useUi
} from '../uiStore'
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
  name: string
  ownerRepoId?: string
  protectedRoot: boolean
}

interface CreationState {
  parentPath: string
  kind: 'file' | 'dir'
  name: string
  error?: string
  busy: boolean
}

interface FileMenuState {
  name: string
  path: string
  kind: 'file' | 'dir'
  parentPath?: string
  ownerRepoId?: string
  protectedRoot: boolean
  anchor: DOMRect
}

interface RenameState {
  path: string
  parentPath: string
  kind: 'file' | 'dir'
  name: string
  originalName: string
  error?: string
  busy: boolean
}

interface DeleteState {
  path: string
  openTabs: number
  dirtyTabs: number
  error?: string
  busy: boolean
}

interface ClipboardFeedback {
  message: string
  error: boolean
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
  const ui = useUi()
  const [children, setChildren] = useState<Record<string, Entry[]>>({})
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [filter, setFilter] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [openMenu, setOpenMenu] = useState<FileMenuState | null>(null)
  const [selected, setSelected] = useState<SelectedEntry | null>(null)
  const [creation, setCreation] = useState<CreationState | null>(null)
  const [renaming, setRenaming] = useState<RenameState | null>(null)
  const [deleting, setDeleting] = useState<DeleteState | null>(null)
  const [clipboardBusy, setClipboardBusy] = useState(false)
  const [clipboardFeedback, setClipboardFeedback] = useState<ClipboardFeedback | null>(null)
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
    setRenaming(null)
    setDeleting(null)
    setClipboardFeedback(null)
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
    setDeleting(null)
    setRenaming(null)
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
      setSelected({
        name,
        path: created.path,
        kind: created.kind,
        parentPath: creation.parentPath,
        protectedRoot: false
      })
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

  function beginRename(target: FileMenuState): void {
    if (target.protectedRoot || !target.parentPath) return
    setOpenMenu(null)
    setDeleting(null)
    setCreation(null)
    setFilter('')
    setRenaming({
      path: target.path,
      parentPath: target.parentPath,
      kind: target.kind,
      name: target.name,
      originalName: target.name,
      busy: false
    })
  }

  async function submitRename(): Promise<void> {
    if (!renaming || renaming.busy) return
    const name = renaming.name.trim()
    if (!name) {
      setRenaming({ ...renaming, error: 'Enter a name' })
      return
    }
    if (name === renaming.originalName) {
      setRenaming(null)
      return
    }
    const wasExpanded = expanded.has(renaming.path)
    setRenaming({ ...renaming, name, error: undefined, busy: true })
    try {
      const renamed = await window.gris.invoke('fs:rename', {
        workspaceId: workspace.id,
        path: renaming.path,
        name
      })
      renameEditorPaths(workspace.id, renamed.oldPath, renamed.path)
      remapFileClipboard(workspace.id, renamed.oldPath, renamed.path)
      setChildren((previous) => {
        const next = { ...previous }
        for (const cachedPath of Object.keys(next)) {
          if (pathIsWithin(cachedPath, renamed.oldPath)) delete next[cachedPath]
        }
        return next
      })
      setExpanded(
        (previous) =>
          new Set(
            [...previous].map((path) =>
              remapRenamedPath(path, renamed.oldPath, renamed.path)
            )
          )
      )
      setSelected({
        name,
        path: renamed.path,
        kind: renamed.kind,
        parentPath: renaming.parentPath,
        protectedRoot: false
      })
      setRenaming(null)
      await load(renaming.parentPath)
      if (renamed.kind === 'dir' && wasExpanded) await load(renamed.path)
    } catch (cause) {
      setRenaming((current) =>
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

  async function confirmDelete(): Promise<void> {
    if (!openMenu || openMenu.protectedRoot) return
    if (!deleting || deleting.path !== openMenu.path) {
      const tabs = editorTabsForPath(workspace.id, openMenu.path)
      setDeleting({
        path: openMenu.path,
        openTabs: tabs.length,
        dirtyTabs: tabs.filter((tab) => tab.kind === 'editor' && tab.dirty).length,
        busy: false
      })
      return
    }
    if (deleting.busy) return
    setDeleting({ ...deleting, busy: true, error: undefined })
    try {
      const removed = await window.gris.invoke('fs:delete', {
        workspaceId: workspace.id,
        path: openMenu.path
      })
      closeEditorTabsForPath(workspace.id, removed.path)
      clearFileClipboardForPath(workspace.id, removed.path)
      setChildren((previous) => {
        const next = { ...previous }
        for (const cachedPath of Object.keys(next)) {
          if (pathIsWithin(cachedPath, removed.path)) delete next[cachedPath]
        }
        return next
      })
      setExpanded(
        (previous) => new Set([...previous].filter((path) => !pathIsWithin(path, removed.path)))
      )
      if (selected && pathIsWithin(selected.path, removed.path)) setSelected(null)
      const parentPath = openMenu.parentPath
      setOpenMenu(null)
      setDeleting(null)
      if (parentPath) await load(parentPath)
    } catch (cause) {
      setDeleting((current) =>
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

  function copySelection(target: SelectedEntry): void {
    if (target.protectedRoot) {
      setClipboardFeedback({
        message: 'Project and worktree roots cannot be copied from the explorer',
        error: true
      })
      closeContextMenu()
      return
    }
    setFileClipboard({
      sourceWorkspaceId: workspace.id,
      path: target.path,
      name: target.name,
      kind: target.kind
    })
    setClipboardFeedback({ message: `Copied “${target.name}”`, error: false })
    closeContextMenu()
  }

  async function pasteInto(parentPath: string): Promise<void> {
    const clipboard = ui.fileClipboard
    if (!clipboard || clipboardBusy) return
    setClipboardBusy(true)
    setClipboardFeedback(null)
    try {
      const copied = await window.gris.invoke('fs:copy', {
        sourceWorkspaceId: clipboard.sourceWorkspaceId,
        sourcePath: clipboard.path,
        destinationWorkspaceId: workspace.id,
        parentPath
      })
      setSelected({
        name: copied.name,
        path: copied.path,
        kind: copied.kind,
        parentPath,
        protectedRoot: false
      })
      await load(parentPath)
      setClipboardFeedback({ message: `Pasted “${copied.name}”`, error: false })
      closeContextMenu()
    } catch (cause) {
      setClipboardFeedback({
        message: cause instanceof Error ? cause.message : String(cause),
        error: true
      })
      closeContextMenu()
    } finally {
      setClipboardBusy(false)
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
    ;(event.currentTarget as HTMLElement).focus({ preventScroll: true })
    setRenaming(null)
    setDeleting(null)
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
            name: entry.name,
            path: entry.path,
            kind: entry.kind,
            parentPath: path,
            ownerRepoId: entry.ownerRepoId,
            protectedRoot: entry.isRepoRoot
          }
          const isSelected = selected?.path === entry.path
          if (renaming?.path === entry.path) {
            const extensionAt = entry.kind === 'file' ? renaming.name.lastIndexOf('.') : -1
            return (
              <div key={entry.path}>
                <div
                  className="flex min-w-0 items-center gap-1.5 py-[3px] pr-1"
                  style={{ paddingLeft: `${depth * 14 + 7}px` }}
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
                  <FileEntryIcon name={renaming.name} kind={entry.kind} open={isOpen} />
                  <input
                    autoFocus
                    className="min-w-0 flex-1 rounded border border-primary/40 bg-background/85 px-1.5 py-0.5 font-mono text-xs outline-none shadow-sm"
                    aria-label={`Rename ${entry.name}`}
                    value={renaming.name}
                    disabled={renaming.busy}
                    onFocus={(event) =>
                      event.currentTarget.setSelectionRange(
                        0,
                        extensionAt > 0 ? extensionAt : renaming.name.length
                      )
                    }
                    onChange={(event) =>
                      setRenaming((current) =>
                        current
                          ? { ...current, name: event.target.value, error: undefined }
                          : null
                      )
                    }
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') void submitRename()
                      if (event.key === 'Escape') setRenaming(null)
                    }}
                  />
                </div>
                {renaming.error && (
                  <p
                    className="pr-2 pt-0.5 text-[10px] text-destructive"
                    style={{ paddingLeft: `${depth * 14 + 42}px` }}
                  >
                    {renaming.error}
                  </p>
                )}
                {isOpen && renderLevel(entry.path, depth + 1)}
              </div>
            )
          }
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
                      setDeleting(null)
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

  function closeContextMenu(): void {
    setOpenMenu(null)
    setDeleting(null)
  }

  return (
    <aside
      className="flex w-full flex-col border-l border-border bg-panel/60"
      tabIndex={-1}
      onKeyDown={(event) => {
        const target = event.target as HTMLElement
        const action = explorerClipboardShortcut({
          key: event.key,
          metaKey: event.metaKey,
          ctrlKey: event.ctrlKey,
          editableTarget:
            target.isContentEditable || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA',
          hasSelection: !!selected,
          hasClipboard: !!ui.fileClipboard
        })
        if (action === 'copy' && selected) {
          event.preventDefault()
          copySelection(selected)
        }
        if (action === 'paste') {
          event.preventDefault()
          void pasteInto(toolbarParent)
        }
      }}
    >
      <div
        className="shrink-0 border-b border-border"
        style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
      >
        <div className="flex h-9 items-center px-3">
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
            <span className="truncate font-mono text-xs text-muted-foreground">
              {workspace.name}
            </span>
          )}
          <div className="ml-auto">
            <PanelSwitch />
          </div>
        </div>
        <div
          className="flex h-8 items-center justify-end gap-0.5 px-3"
          data-panel-toolbar="files"
        >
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
      </div>
      <div className="shrink-0 p-2">
        <input
          className="w-full rounded-md border border-input bg-background/60 px-2 py-1 font-mono text-xs placeholder:text-muted-foreground/60"
          placeholder="Find files"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        {ui.fileClipboard && (
          <div
            className="mt-1.5 flex min-w-0 items-center gap-1.5 rounded border border-border bg-background/35 px-1.5 py-1"
            title={`Copied from ${ui.fileClipboard.path}`}
          >
            <Copy size={10} className="shrink-0 text-muted-foreground" />
            <span className="shrink-0 font-mono text-[9px] text-muted-foreground">clipboard</span>
            <span className="min-w-0 flex-1 truncate font-mono text-[10px]">
              {ui.fileClipboard.name}
            </span>
            <button
              className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
              title="Clear file clipboard"
              aria-label="Clear file clipboard"
              onClick={() => {
                setFileClipboard(undefined)
                setClipboardFeedback(null)
              }}
            >
              <X size={10} />
            </button>
          </div>
        )}
        {clipboardFeedback && (
          <p
            className={cn(
              'mt-1 truncate px-1 font-mono text-[9px]',
              clipboardFeedback.error ? 'text-destructive' : 'text-muted-foreground'
            )}
            title={clipboardFeedback.message}
          >
            {clipboardFeedback.message}
          </p>
        )}
      </div>
      <div
        className="min-h-0 flex-1 overflow-y-auto px-1 pb-2"
        onContextMenu={(event) => {
          if (event.target !== event.currentTarget) return
          showContextMenu(event, {
            name: workspace.name,
            path: roots[0],
            kind: 'dir',
            protectedRoot: true
          })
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
                        setSelected({
                          name,
                          path: wt.path,
                          kind: 'dir',
                          ownerRepoId: wt.repoId,
                          protectedRoot: true
                        })
                        toggleDirectory(wt.path)
                      }}
                      onContextMenu={(event) =>
                        showContextMenu(event, {
                          name,
                          path: wt.path,
                          kind: 'dir',
                          ownerRepoId: wt.repoId,
                          protectedRoot: true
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
                          name,
                          path: wt.path,
                          kind: 'dir' as const,
                          ownerRepoId: wt.repoId,
                          protectedRoot: true
                        }
                        setSelected(target)
                        setDeleting(null)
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
          onClose={closeContextMenu}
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
                    closeContextMenu()
                  }}
                >
                  Open in editor
                </button>
              ) : (
                <button
                  className={menuRow}
                  onClick={() => {
                    toggleDirectory(openMenu.path)
                    closeContextMenu()
                  }}
                >
                  {expanded.has(openMenu.path) ? 'Collapse folder' : 'Expand folder'}
                </button>
              )}
              {!openMenu.protectedRoot && (
                <>
                  <button className={menuRow} onClick={() => beginRename(openMenu)}>
                    <Pencil size={12} /> Rename…
                  </button>
                  <button className={menuRow} onClick={() => copySelection(openMenu)}>
                    <Copy size={12} /> Copy
                    <span className="ml-auto font-mono text-[9px] text-muted-foreground">⌘C</span>
                  </button>
                </>
              )}
              <div className="my-1 border-t border-border" />
              <button
                className={cn(menuRow, 'disabled:pointer-events-none disabled:opacity-35')}
                disabled={!ui.fileClipboard || clipboardBusy}
                onClick={() => void pasteInto(menuParent)}
              >
                <ClipboardPaste size={12} />
                {clipboardBusy
                  ? 'Pasting…'
                  : ui.fileClipboard
                    ? `Paste “${ui.fileClipboard.name}”`
                    : 'Paste'}
                <span className="ml-auto font-mono text-[9px] text-muted-foreground">⌘V</span>
              </button>
              <button className={menuRow} onClick={() => beginCreate(menuParent, 'file')}>
                <FilePlus2 size={12} /> New File…
              </button>
              <button className={menuRow} onClick={() => beginCreate(menuParent, 'dir')}>
                <FolderPlus size={12} /> New Folder…
              </button>
              <div className="my-1 border-t border-border" />
            </>
          }
          trailingActions={
            openMenu.protectedRoot ? (
              <p className="px-2 py-1 text-[10px] leading-relaxed text-muted-foreground">
                Project and worktree roots are managed from their workspace or task menu.
              </p>
            ) : (
              <>
                {deleting?.path === openMenu.path && (
                  <div className="mx-1 mb-1 rounded-md border border-destructive/25 bg-destructive/5 px-2 py-1.5">
                    <p className="text-[10px] leading-relaxed text-destructive">
                      {openMenu.kind === 'dir'
                        ? `Permanently delete “${openMenu.name}” and everything inside?`
                        : `Permanently delete “${openMenu.name}”?`}
                    </p>
                    {deleting.openTabs > 0 && (
                      <p className="mt-1 text-[9px] leading-relaxed text-muted-foreground">
                        Closes {deleting.openTabs} open {deleting.openTabs === 1 ? 'editor' : 'editors'}
                        {deleting.dirtyTabs > 0
                          ? `, including ${deleting.dirtyTabs} with unsaved changes`
                          : ''}
                        .
                      </p>
                    )}
                    {deleting.error && (
                      <p className="mt-1 text-[9px] leading-relaxed text-destructive">
                        {deleting.error}
                      </p>
                    )}
                  </div>
                )}
                <button
                  className={cn(
                    menuRow,
                    'text-destructive hover:bg-destructive/15',
                    deleting?.busy && 'pointer-events-none opacity-50'
                  )}
                  onClick={() => void confirmDelete()}
                >
                  <Trash2 size={12} />
                  {deleting?.path === openMenu.path
                    ? deleting.busy
                      ? 'Deleting…'
                      : 'Click again to delete'
                    : `Delete ${openMenu.kind === 'dir' ? 'Folder' : 'File'}…`}
                </button>
              </>
            )
          }
        />
      )}
    </aside>
  )
}
