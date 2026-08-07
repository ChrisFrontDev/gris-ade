import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Maximize2, Minimize2, SquareSplitHorizontal, SquareSplitVertical } from 'lucide-react'
import { PUSH } from '@shared/ipc'
import { isToggleContextShortcut } from '@shared/shortcuts'
import type { AppState, TaskRecord, WorkspaceRoot } from '@shared/types'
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
import type { ContextLayoutState } from './lib/contextLayout'
import { ResizeHandle } from './components/ResizeHandle'
import { Sidebar } from './components/Sidebar'
import { StatusBar } from './components/StatusBar'
import { FilePanel } from './components/FilePanel'
import { Term } from './components/Term'
import { TaskWizard } from './components/TaskWizard'
import { BrowserTab } from './components/BrowserTab'
import { CommandMenu } from './components/CommandMenu'
import { AgentPanel } from './components/AgentPanel'
import { EditorTab } from './components/EditorTab'
import { DiffTab } from './components/DiffTab'
import { TranscriptTab } from './components/TranscriptTab'
import { GitPanel } from './components/GitPanel'
import { TabContextMenu } from './components/TabContextMenu'
import { UnsavedTabCloseDialog } from './components/UnsavedTabCloseDialog'
import { KanbanView } from './screens/KanbanView'
import { MissionControlView } from './screens/MissionControlView'
import { ReviewView } from './screens/ReviewView'
import { FinishTaskView } from './screens/FinishTaskView'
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
              className="ml-0.5 shrink-0 rounded px-0.5 leading-none text-muted-foreground opacity-0 hover:text-foreground group-hover:opacity-100 group-focus-within:opacity-100"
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

/** One workspace/task surface. Inactive surfaces stay mounted but hidden. */
function ContextSurface({
  layout,
  workspace,
  task,
  state,
  tabs,
  activeContext,
  leftCollapsed,
  onOpenMenu,
  onRequestClose
}: {
  layout: ContextLayoutState
  workspace: WorkspaceRoot
  task?: TaskRecord
  state: AppState
  tabs: Tab[]
  activeContext: boolean
  leftCollapsed: boolean
  onOpenMenu: () => void
  onRequestClose: (tab: Tab) => void
}): React.JSX.Element {
  const [draggedTabId, setDraggedTabId] = useState<string | null>(null)
  const [paneDrop, setPaneDrop] = useState<{ group: string; region: PaneDropRegion } | null>(null)
  const visibleTabs = tabsForContext(tabs, layout.workspaceId, layout.taskId)
  const leafIds = gridLeaves(layout.grid)
  const firstLeaf = leafIds[0]
  const multiPane = leafIds.length > 1

  const renderPane = (group: string): React.JSX.Element => {
    const groupTabs = visibleTabs.filter(
      (tab) => (layout.groupOf[tab.id] ?? 'main') === group
    )
    const activeTab =
      groupTabs.find((tab) => tab.id === layout.activeByGroup[group]) ?? groupTabs[0]
    const draggedSource = draggedTabId ? (layout.groupOf[draggedTabId] ?? 'main') : undefined
    const draggedSourceCount = draggedSource
      ? visibleTabs.filter(
          (candidate) => (layout.groupOf[candidate.id] ?? 'main') === draggedSource
        ).length
      : 0
    const canSplitDragged =
      !!draggedTabId && (draggedSource !== group || draggedSourceCount > 1)

    return (
      <div
        className={cn(
          'flex min-h-0 min-w-0 flex-1 flex-col',
          activeContext &&
            multiPane &&
            !layout.maximizedGroup &&
            group === layout.focusedGroup &&
            'ring-1 ring-inset ring-primary/35'
        )}
        onMouseDownCapture={() => activeContext && focusGroup(group)}
      >
        <TabStrip
          workspace={workspace}
          group={group}
          canSplit={groupTabs.length > 1}
          canMaximize={multiPane}
          isMaximized={layout.maximizedGroup === group}
          contextLabel={
            group === firstLeaf || layout.maximizedGroup === group
              ? task
                ? task.slug
                : 'primary'
              : undefined
          }
          tabs={groupTabs}
          activeTabId={activeTab?.id}
          onOpenMenu={activeContext ? onOpenMenu : undefined}
          onRequestClose={onRequestClose}
          onTabDragStart={(tabId) => {
            setDraggedTabId(tabId)
            setPaneDrop(null)
          }}
          onTabDragEnd={() => {
            setDraggedTabId(null)
            setPaneDrop(null)
          }}
          trafficLightInset={
            activeContext &&
            (group === firstLeaf || layout.maximizedGroup === group) &&
            leftCollapsed
          }
        />
        <div
          className="relative min-h-0 flex-1"
          onDragOver={(event) => {
            if (!activeContext || !draggedTabId || !event.dataTransfer.types.includes(TAB_MIME)) {
              return
            }
            event.preventDefault()
            event.dataTransfer.dropEffect = 'move'
            const rect = event.currentTarget.getBoundingClientRect()
            const candidate = paneDropRegion(rect, event.clientX, event.clientY)
            const region = candidate === 'center' || canSplitDragged ? candidate : 'center'
            setPaneDrop((current) =>
              current?.group === group && current.region === region
                ? current
                : { group, region }
            )
          }}
          onDragLeave={(event) => {
            const related = event.relatedTarget
            if (!(related instanceof Node) || !event.currentTarget.contains(related)) {
              setPaneDrop(null)
            }
          }}
          onDrop={(event) => {
            if (!activeContext || !draggedTabId) return
            event.preventDefault()
            event.stopPropagation()
            const id = event.dataTransfer.getData(TAB_MIME) || draggedTabId
            const rect = event.currentTarget.getBoundingClientRect()
            const candidate =
              paneDrop?.group === group
                ? paneDrop.region
                : paneDropRegion(rect, event.clientX, event.clientY)
            const region = candidate === 'center' || canSplitDragged ? candidate : 'center'
            if (region === 'center') {
              if ((layout.groupOf[id] ?? 'main') !== group) moveTab(id, { toGroup: group })
            } else {
              splitTab(id, group, region)
            }
            setDraggedTabId(null)
            setPaneDrop(null)
          }}
        >
          {activeContext && draggedTabId && paneDrop?.group === group && (
            <PaneDropOverlay region={paneDrop.region} />
          )}

          {activeContext && activeTab?.kind === 'overview' && (
            <div className="h-full overflow-y-auto p-4">
              <WorkspaceView workspace={workspace} state={state} />
            </div>
          )}
          {activeContext && activeTab?.kind === 'review' && (
            <ReviewView
              workspace={workspace}
              scope={
                activeTab.taskId
                  ? { kind: 'task', taskId: activeTab.taskId }
                  : { kind: 'primary' }
              }
              agentSessionId={activeTab.sessionId}
              onClose={() => closeTab(activeTab.id)}
            />
          )}
          {activeContext && activeTab?.kind === 'finish' && (
            <FinishTaskView
              workspace={workspace}
              taskId={activeTab.taskId}
              onClose={() => closeTab(activeTab.id)}
            />
          )}
          {activeContext && activeTab?.kind === 'diff' && (
            <DiffTab workspaceId={activeTab.workspaceId} request={activeTab.request} />
          )}
          {activeContext && activeTab?.kind === 'mission' && (
            <div className="h-full overflow-y-auto p-4">
              <MissionControlView state={state} />
            </div>
          )}
          {activeContext && activeTab?.kind === 'transcript' && (
            <TranscriptTab
              sessionId={activeTab.sessionId}
              state={state}
              initialMode={activeTab.initialMode}
              modeRequestId={activeTab.modeRequestId}
            />
          )}
          {activeContext && activeTab?.kind === 'kanban' && (
            <div className="h-full overflow-y-auto p-4">
              <KanbanView state={state} />
            </div>
          )}

          {visibleTabs
            .filter(
              (tab): tab is Extract<Tab, { kind: 'terminal' | 'editor' | 'browser' }> =>
                (tab.kind === 'terminal' || tab.kind === 'editor' || tab.kind === 'browser') &&
                (layout.groupOf[tab.id] ?? 'main') === group
            )
            .map((tab) => (
              <div
                key={tab.id}
                className={cn(
                  'absolute inset-0 bg-term',
                  tab.kind === 'terminal' && 'p-1',
                  !activeContext || tab.id !== activeTab?.id ? 'invisible' : undefined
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

          {activeContext && !activeTab && (
            <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
              no tabs here in this context — drag one over
            </div>
          )}
        </div>
      </div>
    )
  }

  return (
    <div
      className={cn(
        'absolute inset-0 flex min-h-0 min-w-0',
        !activeContext && 'invisible pointer-events-none'
      )}
      data-context-key={layout.key}
    >
      <GridView node={layout.grid} renderLeaf={renderPane} maximized={layout.maximizedGroup} />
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
  useLayoutEffect(() => {
    syncContext(workspace?.id, task?.id)
  }, [workspace?.id, task?.id])

  // global shortcuts: ⌘T terminal · ⌘⇧P Primary/last task · ⌘K launcher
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
      } else if (
        isToggleContextShortcut({
          type: 'keyDown',
          key: e.key,
          meta: e.metaKey,
          control: e.ctrlKey,
          shift: e.shiftKey,
          alt: e.altKey,
          isAutoRepeat: e.repeat
        })
      ) {
        e.preventDefault()
        if (workspace) {
          void window.gris.invoke('task:togglePrimaryLast', { workspaceId: workspace.id })
        }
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
  }, [workspace, task?.id])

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
          <ol className="mx-auto mb-5 w-fit space-y-1 text-left font-mono text-[11px] text-muted-foreground">
            <li>
              <span className="text-foreground/70">1</span> add a workspace folder
            </li>
            <li>
              <span className="text-foreground/70">2</span> register detected repos
            </li>
            <li>
              <span className="text-foreground/70">3</span> create a task with linked worktrees
            </li>
          </ol>
          <button
            className="rounded-md bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground hover:opacity-90"
            onClick={() => void window.gris.invoke('workspace:pickAndAdd', undefined)}
          >
            Add workspace…
          </button>
          <p className="mt-4 text-[11px] text-muted-foreground/70">
            Registration is always explicit — Gris never touches a repo you didn't choose.
          </p>
        </div>
      </div>
    )
  }

  const mountedContexts = Object.values(ui.contextLayouts).flatMap((layout) => {
    const contextWorkspace = state.workspaces.find((candidate) => candidate.id === layout.workspaceId)
    if (!contextWorkspace) return []
    const contextTask = layout.taskId
      ? contextWorkspace.tasks.find((candidate) => candidate.id === layout.taskId)
      : undefined
    return [{ layout, workspace: contextWorkspace, task: contextTask }]
  })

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

        <div className="relative flex min-w-0 flex-1">
          {mountedContexts.map((mounted) => (
            <ContextSurface
              key={mounted.layout.key}
              layout={mounted.layout}
              workspace={mounted.workspace}
              task={mounted.task}
              state={state}
              tabs={ui.tabs}
              activeContext={mounted.layout.key === ui.contextKey}
              leftCollapsed={ui.layout.leftCollapsed}
              onOpenMenu={() => setShowMenu(true)}
              onRequestClose={requestClose}
            />
          ))}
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
              ) : ui.rightPanel === 'agents' ? (
                <AgentPanel workspace={workspace} task={task ?? undefined} state={state} />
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
