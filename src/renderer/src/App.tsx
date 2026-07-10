import { Fragment, useEffect, useRef, useState } from 'react'
import { Maximize2, Minimize2, SquareSplitHorizontal, SquareSplitVertical } from 'lucide-react'
import { PUSH } from '@shared/ipc'
import type { WorkspaceRoot } from '@shared/types'
import { cn } from '@/lib/utils'
import { repoColor } from '@/lib/repoHue'
import { activeTask, activeWorkspace, useAppState } from './store'
import {
  activateTab,
  closeTab,
  focusGroup,
  gridLeaves,
  markTerminalExited,
  moveTab,
  openBrowserTab,
  openKanban,
  openMissionControl,
  openTerminalTab,
  setGridSizes,
  setPanelWidth,
  setRightPanel,
  splitGroup,
  splitTab,
  syncContext,
  tabsForContext,
  toggleMaximizedGroup,
  togglePanel,
  useUi,
  type GridNode,
  type Tab
} from './uiStore'
import { paneDropRegion, type PaneDropRegion } from './lib/tabInteractions'
import { ResizeHandle } from './components/ResizeHandle'
import { Sidebar } from './components/Sidebar'
import { StatusBar } from './components/StatusBar'
import { FilePanel } from './components/FilePanel'
import { Term } from './components/Term'
import { TaskWizard } from './components/TaskWizard'
import { BrowserTab } from './components/BrowserTab'
import { CommandMenu } from './components/CommandMenu'
import { EditorTab } from './components/EditorTab'
import { DiffTab } from './components/DiffTab'
import { TranscriptTab } from './components/TranscriptTab'
import { GitPanel } from './components/GitPanel'
import { TabContextMenu } from './components/TabContextMenu'
import { UnsavedTabCloseDialog } from './components/UnsavedTabCloseDialog'
import { KanbanView } from './screens/KanbanView'
import { MissionControlView } from './screens/MissionControlView'
import { ReviewView } from './screens/ReviewView'
import { WorkspaceView } from './screens/WorkspaceView'

const TAB_MIME = 'application/x-gris-tab'

function TabStrip({
  workspace,
  group,
  canSplit,
  canMaximize,
  isMaximized,
  contextLabel,
  tabs,
  activeTabId,
  onOpenMenu,
  onRequestClose,
  onTabDragStart,
  onTabDragEnd,
  trafficLightInset
}: {
  workspace: WorkspaceRoot
  group: string
  /** the group holds ≥2 tabs, so one can leave into a new pane */
  canSplit: boolean
  /** multiple panes exist — this one can take the whole center area */
  canMaximize: boolean
  isMaximized: boolean
  contextLabel?: string
  tabs: Tab[]
  activeTabId?: string
  onOpenMenu?: () => void
  onRequestClose: (tab: Tab) => void
  onTabDragStart: (tabId: string) => void
  onTabDragEnd: () => void
  /** sidebar hidden → the macOS traffic lights overlap our top-left corner */
  trafficLightInset: boolean
}): React.JSX.Element {
  const [dropTarget, setDropTarget] = useState<string | 'end' | null>(null)
  const [contextMenu, setContextMenu] = useState<{ tabId: string; x: number; y: number } | null>(
    null
  )

  function draggedId(e: React.DragEvent): string {
    return e.dataTransfer.getData(TAB_MIME)
  }

  return (
    <div
      className={cn(
        'flex h-11 shrink-0 items-center gap-0.5 overflow-x-auto border-b border-border px-2',
        trafficLightInset && 'pl-20'
      )}
      style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(TAB_MIME)) {
          e.preventDefault()
          setDropTarget((prev) => prev ?? 'end')
        }
      }}
      onDragLeave={() => setDropTarget(null)}
      onDrop={(e) => {
        e.preventDefault()
        setDropTarget(null)
        const id = draggedId(e)
        if (id) moveTab(id, { toGroup: group })
      }}
    >
      {contextLabel && (
        <span
          className="mr-1 shrink-0 rounded bg-panel px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
          title={`working context: ${contextLabel} — tabs and source control follow it`}
        >
          {contextLabel}
        </span>
      )}
      {tabs.map((tab: Tab) => (
        <div
          key={tab.id}
          className={cn(
            'group flex max-w-52 cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1.5',
            tab.id === activeTabId
              ? 'bg-accent text-foreground'
              : 'text-muted-foreground hover:text-foreground',
            dropTarget === tab.id && 'ring-1 ring-primary/60'
          )}
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          draggable
          onDragStart={(e) => {
            e.dataTransfer.setData(TAB_MIME, tab.id)
            e.dataTransfer.effectAllowed = 'move'
            onTabDragStart(tab.id)
          }}
          onDragEnd={onTabDragEnd}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes(TAB_MIME)) {
              e.preventDefault()
              e.stopPropagation()
              setDropTarget(tab.id)
            }
          }}
          onDrop={(e) => {
            e.preventDefault()
            e.stopPropagation()
            setDropTarget(null)
            const id = draggedId(e)
            if (id && id !== tab.id) moveTab(id, { toGroup: group, beforeId: tab.id })
          }}
          onClick={() => activateTab(tab.id)}
          onContextMenu={(e) => {
            e.preventDefault()
            e.stopPropagation()
            activateTab(tab.id)
            setContextMenu({ tabId: tab.id, x: e.clientX, y: e.clientY })
          }}
        >
          {(tab.kind === 'terminal' || tab.kind === 'editor' || tab.kind === 'diff') &&
            tab.repoName && (
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ background: repoColor(tab.repoName) }}
              />
            )}
          {tab.kind === 'browser' && (
            <span className="shrink-0 font-mono text-[10px] text-muted-foreground">◍</span>
          )}
          <span
            className={cn(
              'truncate text-xs',
              (tab.kind === 'terminal' || tab.kind === 'editor' || tab.kind === 'diff') &&
                'font-mono text-[11px]'
            )}
          >
            {tab.label}
          </span>
          {tab.kind === 'editor' && tab.dirty && (
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-foreground/70" title="unsaved" />
          )}
          {tab.kind !== 'overview' && (
            <button
              className="ml-0.5 shrink-0 rounded px-0.5 leading-none text-muted-foreground opacity-0 hover:text-foreground group-hover:opacity-100"
              onClick={(e) => {
                e.stopPropagation()
                onRequestClose(tab)
              }}
            >
              ×
            </button>
          )}
        </div>
      ))}
      {onOpenMenu && (
        <button
          className="shrink-0 rounded-md px-2 py-1 text-sm text-muted-foreground hover:bg-accent hover:text-foreground"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          title={`Open any file, URL, agent… (workspace: ${workspace.name})`}
          onClick={onOpenMenu}
        >
          +
        </button>
      )}
      {((canSplit && activeTabId) || canMaximize || isMaximized) && (
        <span className="ml-auto flex shrink-0 items-center">
          {canSplit && activeTabId && !isMaximized && (
            <>
              <button
                className="rounded-md px-1.5 py-1 font-mono text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
                title="Split right — move this tab into a new pane beside this one"
                onClick={() => splitGroup(group, 'row')}
              >
                <SquareSplitHorizontal size={14} />
              </button>
              <button
                className="rounded-md px-1.5 py-1 font-mono text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
                title="Split down — move this tab into a new pane below this one"
                onClick={() => splitGroup(group, 'column')}
              >
                <SquareSplitVertical size={14} />
              </button>
            </>
          )}
          {(canMaximize || isMaximized) && (
            <button
              className={cn(
                'rounded-md px-1.5 py-1 font-mono text-xs hover:bg-accent hover:text-foreground',
                isMaximized ? 'text-primary' : 'text-muted-foreground'
              )}
              style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
              title={
                isMaximized
                  ? 'Restore — back to the split layout'
                  : 'Maximize this pane — the other panes hide (and keep running) until you restore'
              }
              onClick={() => toggleMaximizedGroup(group)}
            >
              {isMaximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            </button>
          )}
        </span>
      )}
      {contextMenu &&
        (() => {
          const tab = tabs.find((candidate) => candidate.id === contextMenu.tabId)
          return tab ? (
            <TabContextMenu
              tab={tab}
              tabs={tabs}
              point={contextMenu}
              onClose={() => setContextMenu(null)}
            />
          ) : null
        })()}
    </div>
  )
}

const DROP_REGION_CLASS: Record<PaneDropRegion, string> = {
  left: 'inset-y-1 left-1 w-[48%]',
  right: 'inset-y-1 right-1 w-[48%]',
  top: 'inset-x-1 top-1 h-[48%]',
  bottom: 'inset-x-1 bottom-1 h-[48%]',
  center: 'inset-[18%]'
}

function PaneDropOverlay({ region }: { region: PaneDropRegion }): React.JSX.Element {
  return (
    <div className="pointer-events-none absolute inset-2 z-50 rounded-lg border border-primary/30 bg-primary/5 shadow-inner">
      <div
        className={cn(
          'absolute flex items-center justify-center rounded-md border border-primary/70 bg-primary/15 shadow-lg backdrop-blur-[2px]',
          DROP_REGION_CLASS[region]
        )}
      >
        <span className="rounded bg-background/75 px-2 py-1 font-mono text-[10px] text-primary shadow-sm">
          {region === 'center' ? 'move here' : `split ${region}`}
        </span>
      </div>
    </div>
  )
}

/** Drags the boundary between two adjacent panes of one split container. */
function GridDivider({
  containerId,
  direction,
  index,
  sizes
}: {
  containerId: string
  direction: 'row' | 'column'
  index: number
  sizes: number[]
}): React.JSX.Element {
  const drag = useRef<{ start: number; first: number } | null>(null)
  const horizontal = direction === 'row'
  return (
    <div
      className={cn(
        'group relative z-10 shrink-0 touch-none select-none',
        horizontal ? '-mx-[3px] w-[6px] cursor-col-resize' : '-my-[3px] h-[6px] cursor-row-resize'
      )}
      onPointerDown={(e) => {
        drag.current = { start: horizontal ? e.clientX : e.clientY, first: sizes[index] }
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        if (!drag.current) return
        const rect = e.currentTarget.parentElement?.getBoundingClientRect()
        if (!rect) return
        const total = horizontal ? rect.width : rect.height
        if (total <= 0) return
        const delta = ((horizontal ? e.clientX : e.clientY) - drag.current.start) / total
        setGridSizes(containerId, index, drag.current.first + delta)
      }}
      onPointerUp={(e) => {
        drag.current = null
        e.currentTarget.releasePointerCapture(e.pointerId)
      }}
      onPointerCancel={() => {
        drag.current = null
      }}
    >
      <div
        className={cn(
          'absolute bg-border transition-colors group-hover:bg-primary/60 group-active:bg-primary',
          horizontal
            ? 'inset-y-0 left-1/2 w-px -translate-x-1/2'
            : 'inset-x-0 top-1/2 h-px -translate-y-1/2'
        )}
      />
    </div>
  )
}

function containsLeaf(node: GridNode, id: string): boolean {
  return node.kind === 'leaf' ? node.id === id : node.children.some((c) => containsLeaf(c, id))
}

/**
 * Recursive editor grid: leaves are panes, splits nest rows/columns.
 * With a maximized pane, every subtree off its path collapses to
 * display:none — still MOUNTED, so hidden terminals keep running and
 * restore is instant — while the path to the maximized leaf gets 100%.
 */
function GridView({
  node,
  renderLeaf,
  maximized
}: {
  node: GridNode
  renderLeaf: (groupId: string) => React.JSX.Element
  maximized?: string
}): React.JSX.Element {
  if (node.kind === 'leaf') return renderLeaf(node.id)
  const horizontal = node.direction === 'row'
  return (
    <div className={cn('flex min-h-0 min-w-0 flex-1', !horizontal && 'flex-col')}>
      {node.children.map((child, i) => {
        const shown = !maximized || containsLeaf(child, maximized)
        return (
          <Fragment key={child.id}>
            {i > 0 && !maximized && (
              <GridDivider
                containerId={node.id}
                direction={node.direction}
                index={i - 1}
                sizes={node.sizes}
              />
            )}
            <div
              className={cn('flex min-h-0 min-w-0', !shown && 'hidden')}
              style={
                maximized
                  ? shown
                    ? { width: '100%', height: '100%' }
                    : undefined
                  : horizontal
                    ? { width: `${node.sizes[i] * 100}%` }
                    : { height: `${node.sizes[i] * 100}%` }
              }
            >
              <GridView node={child} renderLeaf={renderLeaf} maximized={maximized} />
            </div>
          </Fragment>
        )
      })}
    </div>
  )
}

export default function App(): React.JSX.Element {
  const state = useAppState()
  const workspace = activeWorkspace(state)
  const task = activeTask(state)
  const ui = useUi()
  const [showWizard, setShowWizard] = useState(false)
  const [showMenu, setShowMenu] = useState(false)
  const [pendingDirtyClose, setPendingDirtyClose] = useState<
    Extract<Tab, { kind: 'editor' }> | undefined
  >()
  const [draggedTabId, setDraggedTabId] = useState<string | null>(null)
  const [paneDrop, setPaneDrop] = useState<{ group: string; region: PaneDropRegion } | null>(null)

  function requestClose(tab: Tab): void {
    if (tab.kind === 'editor' && tab.dirty) {
      setPendingDirtyClose(tab)
      return
    }
    closeTab(tab.id)
  }

  useEffect(() => {
    return window.gris.on(PUSH.ptyExit, ({ id }) => markTerminalExited(id))
  }, [])

  useEffect(() => {
    return window.gris.on(PUSH.closeActiveTab, () => {
      const tab = ui.tabs.find((candidate) => candidate.id === ui.activeTabId)
      if (tab) requestClose(tab)
    })
  }, [ui.activeTabId, ui.tabs])

  // mirror the working context so new tabs are stamped with it
  useEffect(() => {
    syncContext(workspace?.id, task?.id)
  }, [workspace?.id, task?.id])

  // global shortcuts: ⌘T terminal · ⌘⇧B browser · ⌘K launcher · ⌘⇧M mission control
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.metaKey || e.ctrlKey)) return
      if (e.key === 't' && !e.shiftKey) {
        e.preventDefault()
        if (workspace) {
          void window.gris
            .invoke('pty:openScoped', { workspaceId: workspace.id, taskId: task?.id })
            .then((session) => openTerminalTab(workspace.id, session, task?.id))
        }
      } else if (e.key.toLowerCase() === 'b' && e.shiftKey) {
        e.preventDefault()
        if (workspace) openBrowserTab(workspace.id, 'https://www.google.com')
      } else if (e.key.toLowerCase() === 'm' && e.shiftKey) {
        e.preventDefault()
        openMissionControl()
      } else if (e.key.toLowerCase() === 'g' && e.shiftKey) {
        e.preventDefault()
        setRightPanel('git')
      } else if (e.code === 'KeyB' && !e.shiftKey && e.altKey) {
        // e.code, not e.key: on macOS ⌥B produces '∫'
        e.preventDefault()
        togglePanel('right')
      } else if (e.code === 'KeyB' && !e.shiftKey && !e.altKey) {
        e.preventDefault()
        togglePanel('left')
      } else if (e.key.toLowerCase() === 'k' && e.shiftKey) {
        // must be checked BEFORE the bare-k launcher or ⌘⇧K gets swallowed
        e.preventDefault()
        openKanban()
      } else if (e.key === 'k' && !e.shiftKey) {
        e.preventDefault()
        setShowMenu((v) => !v)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [workspace])

  if (!workspace || !state) {
    return (
      <div
        className="flex h-screen items-center justify-center"
        style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
      >
        <div className="text-center" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
          <p className="mb-1 font-mono text-sm font-semibold tracking-widest text-muted-foreground">
            GRIS ADE
          </p>
          <p className="mb-4 text-xs text-muted-foreground">
            One task, many repos. Add a workspace folder to begin.
          </p>
          <button
            className="rounded-md bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground hover:opacity-90"
            onClick={() => void window.gris.invoke('workspace:pickAndAdd', undefined)}
          >
            Add workspace…
          </button>
        </div>
      </div>
    )
  }

  // only the selected context's tabs are visible (a task, or the
  // workspace's primary checkouts); anything else falls back to overview
  const visibleTabs = tabsForContext(ui.tabs, workspace.id, task?.id)
  const leafIds = gridLeaves(ui.grid)
  const firstLeaf = leafIds[0]
  const multiPane = leafIds.length > 1

  const renderPane = (g: string): React.JSX.Element => {
    const groupTabs = visibleTabs.filter((t) => (ui.groupOf[t.id] ?? 'main') === g)
    const active = groupTabs.find((t) => t.id === ui.activeByGroup[g]) ?? groupTabs[0]
    const globalCount = ui.tabs.filter((t) => (ui.groupOf[t.id] ?? 'main') === g).length
    const draggedSource = draggedTabId ? (ui.groupOf[draggedTabId] ?? 'main') : undefined
    const draggedSourceCount = draggedSource
      ? ui.tabs.filter((candidate) => (ui.groupOf[candidate.id] ?? 'main') === draggedSource).length
      : 0
    const canSplitDragged =
      !!draggedTabId && (draggedSource !== g || draggedSourceCount > 1)
    return (
      <div
        className={cn(
          'flex min-h-0 min-w-0 flex-1 flex-col',
          multiPane && !ui.maximizedGroup && g === ui.focusedGroup && 'ring-1 ring-inset ring-primary/35'
        )}
        onMouseDownCapture={() => focusGroup(g)}
      >
        <TabStrip
          workspace={workspace}
          group={g}
          canSplit={globalCount > 1}
          canMaximize={multiPane}
          isMaximized={ui.maximizedGroup === g}
          contextLabel={
            g === firstLeaf || ui.maximizedGroup === g
              ? task
                ? task.slug
                : 'primary'
              : undefined
          }
          tabs={groupTabs}
          activeTabId={active?.id}
          onOpenMenu={() => setShowMenu(true)}
          onRequestClose={requestClose}
          onTabDragStart={(tabId) => {
            setDraggedTabId(tabId)
            setPaneDrop(null)
          }}
          onTabDragEnd={() => {
            setDraggedTabId(null)
            setPaneDrop(null)
          }}
          trafficLightInset={
            (g === firstLeaf || ui.maximizedGroup === g) && ui.layout.leftCollapsed
          }
        />
        <div
          className="relative min-h-0 flex-1"
          onDragOver={(e) => {
            if (!draggedTabId || !e.dataTransfer.types.includes(TAB_MIME)) return
            e.preventDefault()
            e.dataTransfer.dropEffect = 'move'
            const rect = e.currentTarget.getBoundingClientRect()
            const candidate = paneDropRegion(rect, e.clientX, e.clientY)
            const region = candidate === 'center' || canSplitDragged ? candidate : 'center'
            setPaneDrop((current) =>
              current?.group === g && current.region === region ? current : { group: g, region }
            )
          }}
          onDragLeave={(e) => {
            const related = e.relatedTarget
            if (!(related instanceof Node) || !e.currentTarget.contains(related)) setPaneDrop(null)
          }}
          onDrop={(e) => {
            if (!draggedTabId) return
            e.preventDefault()
            e.stopPropagation()
            const id = e.dataTransfer.getData(TAB_MIME) || draggedTabId
            const rect = e.currentTarget.getBoundingClientRect()
            const candidate =
              paneDrop?.group === g ? paneDrop.region : paneDropRegion(rect, e.clientX, e.clientY)
            const region = candidate === 'center' || canSplitDragged ? candidate : 'center'
            if (region === 'center') {
              if ((ui.groupOf[id] ?? 'main') !== g) moveTab(id, { toGroup: g })
            } else {
              splitTab(id, g, region)
            }
            setDraggedTabId(null)
            setPaneDrop(null)
          }}
        >
          {draggedTabId && paneDrop?.group === g && <PaneDropOverlay region={paneDrop.region} />}
          {/* overview / review render only when active; terminals, editors
              and browsers stay mounted (in their group's pane) so their
              state survives tab switches */}
          {active && active.kind === 'overview' && (
            <div className="h-full overflow-y-auto p-4">
              <WorkspaceView workspace={workspace} state={state} />
            </div>
          )}
          {active &&
            active.kind === 'review' &&
            (() => {
              const reviewTask = workspace.tasks.find((t) => t.id === active.taskId)
              return reviewTask ? (
                <ReviewView
                  workspace={workspace}
                  task={reviewTask}
                  onClose={() => closeTab(active.id)}
                />
              ) : null
            })()}
          {active && active.kind === 'diff' && (
            <DiffTab workspaceId={active.workspaceId} request={active.request} />
          )}
          {active && active.kind === 'mission' && (
            <div className="h-full overflow-y-auto p-4">
              <MissionControlView state={state} />
            </div>
          )}
          {active && active.kind === 'transcript' && (
            <TranscriptTab sessionId={active.sessionId} state={state} />
          )}
          {active && active.kind === 'kanban' && (
            <div className="h-full overflow-y-auto p-4">
              <KanbanView state={state} />
            </div>
          )}
          {ui.tabs
            .filter(
              (t): t is Extract<Tab, { kind: 'terminal' | 'editor' | 'browser' }> =>
                (t.kind === 'terminal' || t.kind === 'editor' || t.kind === 'browser') &&
                (ui.groupOf[t.id] ?? 'main') === g
            )
            .map((tab) => (
              <div
                key={tab.id}
                className={cn(
                  'absolute inset-0 bg-term',
                  tab.kind === 'terminal' && 'p-1',
                  tab.id !== active?.id && 'invisible'
                )}
              >
                {tab.kind === 'terminal' ? (
                  <Term ptyId={tab.ptyId} />
                ) : tab.kind === 'editor' ? (
                  <EditorTab path={tab.path} />
                ) : (
                  <BrowserTab tabId={tab.id} initialUrl={tab.url} />
                )}
              </div>
            ))}
          {!active && (
            <div
              className="flex h-full items-center justify-center text-xs text-muted-foreground"
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes(TAB_MIME)) e.preventDefault()
              }}
              onDrop={(e) => {
                e.preventDefault()
                const id = e.dataTransfer.getData(TAB_MIME)
                if (id) moveTab(id, { toGroup: g })
              }}
            >
              no tabs here in this context — drag one over
            </div>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-screen flex-col">
      <div className="flex min-h-0 flex-1">
        {!ui.layout.leftCollapsed && (
          <>
            <div className="flex shrink-0" style={{ width: ui.layout.leftWidth }}>
              <Sidebar state={state} onNewTask={() => setShowWizard(true)} />
            </div>
            <ResizeHandle
              edge="right"
              width={ui.layout.leftWidth}
              onResize={(w) => setPanelWidth('left', w)}
            />
          </>
        )}

        <div className="flex min-w-0 flex-1">
          <GridView node={ui.grid} renderLeaf={renderPane} maximized={ui.maximizedGroup} />
        </div>

        {!ui.layout.rightCollapsed && (
          <>
            <ResizeHandle
              edge="left"
              width={ui.layout.rightWidth}
              onResize={(w) => setPanelWidth('right', w)}
            />
            <div className="flex shrink-0" style={{ width: ui.layout.rightWidth }}>
              {ui.rightPanel === 'git' ? (
                <GitPanel workspace={workspace} state={state} />
              ) : (
                <FilePanel workspace={workspace} task={task ?? undefined} />
              )}
            </div>
          </>
        )}
      </div>

      <StatusBar workspace={workspace} state={state} />

      {showWizard && <TaskWizard workspace={workspace} onClose={() => setShowWizard(false)} />}
      {showMenu && (
        <CommandMenu workspace={workspace} taskId={task?.id} onClose={() => setShowMenu(false)} />
      )}
      {pendingDirtyClose && (
        <UnsavedTabCloseDialog
          tab={pendingDirtyClose}
          onCancel={() => setPendingDirtyClose(undefined)}
          onDiscard={() => {
            closeTab(pendingDirtyClose.id, true)
            setPendingDirtyClose(undefined)
          }}
        />
      )}
    </div>
  )
}
