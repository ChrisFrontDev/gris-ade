import { Fragment, useEffect, useRef, useState } from 'react'
import { PUSH } from '@shared/ipc'
import type { WorkspaceRoot } from '@shared/types'
import { cn } from '@/lib/utils'
import { repoColor } from '@/lib/repoHue'
import { activeTask, activeWorkspace, useAppState } from './store'
import {
  activateTab,
  closeTab,
  focusGroup,
  markTerminalExited,
  moveTab,
  openBrowserTab,
  openKanban,
  openMissionControl,
  openTerminalTab,
  setPanelWidth,
  setRightPanel,
  setSplitRatio,
  syncContext,
  tabsForContext,
  togglePanel,
  useUi,
  type Tab,
  type TabGroup
} from './uiStore'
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
import { KanbanView } from './screens/KanbanView'
import { MissionControlView } from './screens/MissionControlView'
import { ReviewView } from './screens/ReviewView'
import { WorkspaceView } from './screens/WorkspaceView'

const TAB_MIME = 'application/x-gris-tab'

function TabStrip({
  workspace,
  group,
  split,
  totalTabs,
  contextLabel,
  tabs,
  activeTabId,
  onOpenMenu,
  trafficLightInset
}: {
  workspace: WorkspaceRoot
  group: TabGroup
  split: boolean
  /** visible tabs across all groups — gates the split affordance */
  totalTabs: number
  contextLabel?: string
  tabs: Tab[]
  activeTabId?: string
  onOpenMenu?: () => void
  /** sidebar hidden → the macOS traffic lights overlap our top-left corner */
  trafficLightInset: boolean
}): React.JSX.Element {
  const [dropTarget, setDropTarget] = useState<string | 'end' | null>(null)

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
          }}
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
                closeTab(tab.id)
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
      {!split && group === 0 && totalTabs > 1 && activeTabId && (
        <button
          className="ml-auto shrink-0 rounded-md px-2 py-1 font-mono text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          title="Split right — move this tab to a second pane (drag tabs between panes)"
          onClick={() => moveTab(activeTabId, { toGroup: 1 })}
        >
          ◫
        </button>
      )}
    </div>
  )
}

/** Drags the split ratio between the two editor groups. */
function SplitDivider({
  containerRef
}: {
  containerRef: React.RefObject<HTMLDivElement | null>
}): React.JSX.Element {
  return (
    <div
      className="group relative z-10 -mx-[3px] w-[6px] shrink-0 cursor-col-resize touch-none select-none"
      onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
        const rect = containerRef.current?.getBoundingClientRect()
        if (rect && rect.width > 0) setSplitRatio((e.clientX - rect.left) / rect.width)
      }}
      onPointerUp={(e) => e.currentTarget.releasePointerCapture(e.pointerId)}
    >
      <div className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-border transition-colors group-hover:bg-primary/60 group-active:bg-primary" />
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
  const centerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    return window.gris.on(PUSH.ptyExit, ({ id }) => markTerminalExited(id))
  }, [])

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
  // the split exists while ANY tab (any context) lives in group 1
  const split = ui.tabs.some((t) => (ui.groupOf[t.id] ?? 0) === 1)
  const groups: TabGroup[] = split ? [0, 1] : [0]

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

        <div ref={centerRef} className="flex min-w-0 flex-1">
          {groups.map((g, i) => {
            const groupTabs = visibleTabs.filter((t) => (ui.groupOf[t.id] ?? 0) === g)
            const active = groupTabs.find((t) => t.id === ui.activeByGroup[g]) ?? groupTabs[0]
            return (
              <Fragment key={g}>
                {i > 0 && <SplitDivider containerRef={centerRef} />}
                <div
                  className={cn(
                    'flex min-w-0 flex-col',
                    split && g === ui.focusedGroup && 'ring-1 ring-inset ring-border'
                  )}
                  style={
                    split
                      ? { width: `${(g === 0 ? ui.splitRatio : 1 - ui.splitRatio) * 100}%` }
                      : { flex: 1 }
                  }
                  onMouseDownCapture={() => focusGroup(g)}
                >
                  <TabStrip
                    workspace={workspace}
                    group={g}
                    split={split}
                    totalTabs={visibleTabs.length}
                    contextLabel={g === 0 ? (task ? task.slug : 'primary') : undefined}
                    tabs={groupTabs}
                    activeTabId={active?.id}
                    onOpenMenu={g === 0 ? () => setShowMenu(true) : undefined}
                    trafficLightInset={g === 0 && ui.layout.leftCollapsed}
                  />
                  <div className="relative min-h-0 flex-1">
                    {/* overview / review render only when active; terminals,
                        editors and browsers stay mounted (in their group's
                        pane) so their state survives tab switches */}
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
                          (ui.groupOf[t.id] ?? 0) === g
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
              </Fragment>
            )
          })}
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
    </div>
  )
}
