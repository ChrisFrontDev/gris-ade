import { useEffect, useState } from 'react'
import {
  Ellipsis,
  FolderPlus,
  LocateFixed,
  Plus,
  Radar,
  RefreshCw,
  Settings2,
  SquareKanban
} from 'lucide-react'
import {
  AGENT_CLIS,
  agentLaunchDescription,
  type AgentCli
} from '@shared/agentCatalog'
import type { AgentScope, AppState, TaskRecord, WorkspaceRoot } from '@shared/types'
import { cn, plural } from '@/lib/utils'
import { repoColor } from '@/lib/repoHue'
import {
  activateTab,
  openFinishTaskTab,
  openGitPanel,
  openKanban,
  openMissionControl,
  openReviewTab,
  openTerminalTab
} from '../uiStore'
import { AgentLogo } from './AgentLogo'
import { Chip } from './Chip'
import { OpenInMenu } from './OpenInMenu'
import { TaskActionsMenu } from './TaskActionsMenu'

/**
 * Per-workspace controls: settings live in the overview tab (repos, roles,
 * command profiles), so "settings" jumps there; removal only UNREGISTERS
 * the workspace — no files are touched — and confirms with a second click.
 */
function WorkspaceMenu({
  workspace,
  anchor,
  onNewTask,
  onClose
}: {
  workspace: WorkspaceRoot
  anchor: DOMRect
  onNewTask: () => void
  onClose: () => void
}): React.JSX.Element {
  const [confirmRemove, setConfirmRemove] = useState(false)
  const left = Math.max(8, Math.min(anchor.left, window.innerWidth - 240))
  const top = Math.max(8, Math.min(anchor.bottom + 4, window.innerHeight - 220))
  const row =
    'flex w-full items-center gap-2 rounded px-2 py-1 text-left text-[11px] hover:bg-accent'

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  function activate(): Promise<unknown> {
    return window.gris.invoke('workspace:setActive', { workspaceId: workspace.id })
  }

  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} />
      <div
        className="fixed z-50 w-56 rounded-md border border-border bg-panel p-1 shadow-lg"
        style={{ top, left }}
      >
        <p className="truncate px-2 py-1 font-mono text-[9px] text-muted-foreground" title={workspace.path}>
          {workspace.path}
        </p>
        <button
          className={row}
          title="New task with linked worktrees in this workspace"
          onClick={() => {
            // the wizard reads the ACTIVE workspace — switch first
            void activate().then(onNewTask)
            onClose()
          }}
        >
          <Plus size={12} className="shrink-0" /> New task…
        </button>
        <button
          className={row}
          onClick={() => {
            void activate().then(() => activateTab('overview'))
            onClose()
          }}
        >
          <Settings2 size={12} className="shrink-0" /> Workspace settings{' '}
          <span className="text-muted-foreground">(overview)</span>
        </button>
        <button
          className={row}
          onClick={() => {
            void window.gris.invoke('workspace:refresh', { workspaceId: workspace.id })
            onClose()
          }}
        >
          <RefreshCw size={12} className="shrink-0" /> Refresh repos & detection
        </button>
        <button
          className={row}
          onClick={() => {
            void window.gris.invoke('fs:reveal', { path: workspace.path })
            onClose()
          }}
        >
          <LocateFixed size={12} className="shrink-0" /> Reveal in Finder
        </button>
        <div className="my-1 border-t border-border" />
        <button
          className={cn(row, 'text-destructive hover:bg-destructive/15')}
          title="Unregisters the workspace from gris-ade — files, repos and worktrees on disk are untouched"
          onClick={() => {
            if (!confirmRemove) {
              setConfirmRemove(true)
              return
            }
            void window.gris.invoke('workspace:remove', { workspaceId: workspace.id })
            onClose()
          }}
        >
          {confirmRemove ? '⚠ Click again to remove' : '✕ Remove workspace…'}
        </button>
        {confirmRemove && (
          <p className="px-2 py-1 text-[10px] text-muted-foreground">
            Only unregisters it here — nothing on disk is deleted.
          </p>
        )}
      </div>
    </>
  )
}

/**
 * Task-centric rail: workspace → primary/tasks → repos. The "primary"
 * group holds every registered repo's main checkout; each active task is a
 * peer node whose children are its per-repo worktrees. Clicking a repo row
 * opens the git panel scoped to that exact checkout; double-click opens a
 * terminal there. Agents launch straight from worktree rows.
 */
export function Sidebar({
  state,
  onNewTask
}: {
  state: AppState
  onNewTask: () => void
}): React.JSX.Element {
  const [pinnedOpen, setPinnedOpen] = useState<Set<string>>(new Set())

  function toggleExpand(workspaceId: string): void {
    setPinnedOpen((prev) => {
      const next = new Set(prev)
      if (next.has(workspaceId)) next.delete(workspaceId)
      else next.add(workspaceId)
      return next
    })
  }

  return (
    <aside className="flex w-full flex-col border-r border-border bg-panel/60">
      {/* traffic-light row */}
      <div
        className="flex h-11 shrink-0 items-center pl-20 pr-3"
        style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
      >
        <span className="font-mono text-xs font-semibold tracking-widest text-muted-foreground">
          GRIS
        </span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        <div className="mb-1 flex items-center justify-between px-2 pt-2">
          <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            Workspaces
          </span>
          <div className="flex items-center gap-1">
            <button
              className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
              title="Mission control — everything happening across workspaces (⌘⇧M)"
              onClick={openMissionControl}
            >
              <Radar size={14} />
            </button>
            <button
              className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
              title="Kanban board — tasks across workspaces (⌘⇧K)"
              onClick={openKanban}
            >
              <SquareKanban size={14} />
            </button>
            <button
              className="flex items-center gap-0.5 rounded px-1 py-0.5 font-mono text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
              title="New task with linked worktrees (active workspace)"
              onClick={onNewTask}
            >
              <Plus size={12} /> task
            </button>
            <button
              className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
              title="Add workspace…"
              onClick={() => void window.gris.invoke('workspace:pickAndAdd', undefined)}
            >
              <FolderPlus size={14} />
            </button>
          </div>
        </div>

        {state.workspaces.map((workspace) => {
          const isActive = workspace.id === state.activeWorkspaceId
          const expanded = isActive || pinnedOpen.has(workspace.id)
          return (
            <WorkspaceSection
              key={workspace.id}
              workspace={workspace}
              state={state}
              isActive={isActive}
              expanded={expanded}
              onSelect={() => {
                if (isActive) toggleExpand(workspace.id)
                else void window.gris.invoke('workspace:setActive', { workspaceId: workspace.id })
              }}
              onChevron={() => toggleExpand(workspace.id)}
              onNewTask={onNewTask}
            />
          )
        })}

        {state.workspaces.length === 0 && (
          <div className="px-2 py-2">
            <p className="mb-1.5 text-xs text-muted-foreground">No workspaces yet.</p>
            <button
              className="w-full rounded-md border border-border px-2 py-1 text-left text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
              onClick={() => void window.gris.invoke('workspace:pickAndAdd', undefined)}
            >
              Add workspace…
            </button>
          </div>
        )}
      </div>
    </aside>
  )
}

function WorkspaceSection({
  workspace,
  state,
  isActive,
  expanded,
  onSelect,
  onChevron,
  onNewTask
}: {
  workspace: WorkspaceRoot
  state: AppState
  isActive: boolean
  expanded: boolean
  onSelect: () => void
  onChevron: () => void
  onNewTask: () => void
}): React.JSX.Element {
  /** per-node expand overrides; without one, active-workspace nodes are open */
  const [nodeOverrides, setNodeOverrides] = useState<Record<string, boolean>>({})
  const [wsMenu, setWsMenu] = useState<DOMRect | null>(null)
  const activeTasks = [...workspace.tasks].reverse().filter((t) => t.status === 'active')
  const selectedTaskId = isActive ? state.activeTaskId : undefined

  const isNodeOpen = (key: string): boolean => nodeOverrides[key] ?? isActive
  const toggleNode = (key: string): void =>
    setNodeOverrides((prev) => ({ ...prev, [key]: !isNodeOpen(key) }))

  /** make a task (or, with undefined, the primary checkouts) the working context */
  async function selectContext(taskId?: string): Promise<void> {
    await window.gris.invoke('task:setActive', { workspaceId: workspace.id, taskId })
  }

  async function openScopedTerminal(
    repoId: string,
    repoName: string,
    taskId?: string
  ): Promise<void> {
    const session = await window.gris.invoke('pty:openScoped', {
      workspaceId: workspace.id,
      repoId,
      taskId
    })
    openTerminalTab(workspace.id, { ...session, repoName }, taskId)
  }

  async function spawnAgent(
    scope: AgentScope,
    // repoId omitted = launch at the selected context root
    repoId: string | undefined,
    repoName: string | undefined,
    agent: AgentCli
  ): Promise<void> {
    const taskId = scope.kind === 'task' ? scope.taskId : undefined
    await window.gris.invoke('task:setActive', { workspaceId: workspace.id, taskId })
    const session = await window.gris.invoke('agent:spawn', {
      workspaceId: workspace.id,
      scope,
      repoId,
      agent
    })
    openTerminalTab(workspace.id, { ...session, repoName, agent }, taskId)
  }

  return (
    <div className="mb-1">
      {/* workspace row */}
      <div
        className={cn(
          'group flex cursor-default items-center gap-1.5 rounded-md px-1.5 py-1.5',
          isActive ? 'bg-accent' : 'hover:bg-accent/60'
        )}
        onClick={onSelect}
        title={workspace.path}
      >
        <button
          className={cn(
            'w-3 shrink-0 text-center font-mono text-[10px] text-muted-foreground transition-transform hover:text-foreground',
            expanded && 'rotate-90'
          )}
          onClick={(e) => {
            e.stopPropagation()
            onChevron()
          }}
        >
          ›
        </button>
        <span
          className={cn('truncate text-[13px] font-semibold', !isActive && 'text-muted-foreground')}
        >
          {workspace.name}
        </span>
        <span
          className="ml-auto flex items-center gap-1 group-hover:hidden group-focus-within:hidden"
          title={`${activeTasks.length > 0 ? `${plural(activeTasks.length, 'active task')} · ` : ''}${plural(workspace.repos.length, 'registered repo')}`}
        >
          {activeTasks.length > 0 && <Chip variant="neutral">{activeTasks.length}t</Chip>}
          <Chip variant="neutral">{workspace.repos.length}r</Chip>
        </span>
        <button
          className="ml-auto hidden shrink-0 rounded px-1 py-px font-mono text-[11px] text-muted-foreground hover:bg-background/40 hover:text-foreground group-hover:inline group-focus-within:inline"
          title="Workspace actions — settings, refresh, remove…"
          onClick={(e) => {
            e.stopPropagation()
            setWsMenu(e.currentTarget.getBoundingClientRect())
          }}
        >
          ⋯
        </button>
      </div>
      {wsMenu && (
        <WorkspaceMenu
          workspace={workspace}
          anchor={wsMenu}
          onNewTask={onNewTask}
          onClose={() => setWsMenu(null)}
        />
      )}

      {expanded && (
        <div className="ml-2 border-l border-border/60 pl-1.5">
          <PrimaryGroup
            workspace={workspace}
            state={state}
            isActive={isActive}
            selected={isActive && !selectedTaskId}
            open={isNodeOpen(`primary:${workspace.id}`)}
            onToggle={() => toggleNode(`primary:${workspace.id}`)}
            onSelect={() => selectContext(undefined)}
            onOpenTerminal={openScopedTerminal}
            onSpawnAgent={spawnAgent}
          />

          {activeTasks.map((task) => (
            <TaskNode
              key={task.id}
              workspace={workspace}
              state={state}
              task={task}
              selected={selectedTaskId === task.id}
              open={isNodeOpen(`task:${task.id}`)}
              onToggle={() => toggleNode(`task:${task.id}`)}
              onSelect={() => selectContext(task.id)}
              onOpenTerminal={openScopedTerminal}
              onSpawnAgent={spawnAgent}
            />
          ))}
        </div>
      )}
    </div>
  )
}

/** The repos' primary checkouts, plus repo-level housekeeping (detected, duplicates). */
function PrimaryGroup({
  workspace,
  state,
  isActive,
  selected,
  open,
  onToggle,
  onSelect,
  onOpenTerminal,
  onSpawnAgent
}: {
  workspace: WorkspaceRoot
  state: AppState
  isActive: boolean
  selected: boolean
  open: boolean
  onToggle: () => void
  onSelect: () => void
  onOpenTerminal: (repoId: string, repoName: string) => Promise<void>
  onSpawnAgent: (
    scope: AgentScope,
    repoId: string | undefined,
    repoName: string | undefined,
    agent: AgentCli
  ) => Promise<void>
}): React.JSX.Element {
  const [showDetected, setShowDetected] = useState(false)
  const [openMenu, setOpenMenu] = useState<{ path: string; anchor: DOMRect } | null>(null)
  const detected = workspace.detectedUnregistered
  const unresolvedDuplicates = workspace.duplicateGroups.filter((g) => !g.resolution).length
  const dirtyCount = workspace.repos.filter((r) => state.gitStatus[r.id]?.dirty).length

  return (
    <div className="mb-0.5">
      <div
        role="button"
        tabIndex={0}
        className={cn(
          'group flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left',
          selected ? 'bg-accent' : 'hover:bg-accent/60'
        )}
        title="the repos' main checkouts — click to make this the working context"
        onClick={() => (selected ? onToggle() : onSelect())}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            if (selected) onToggle()
            else onSelect()
          }
        }}
      >
        <span
          className={cn(
            'w-3 shrink-0 text-center font-mono text-[10px] text-muted-foreground transition-transform hover:text-foreground',
            open && 'rotate-90'
          )}
          onClick={(e) => {
            e.stopPropagation()
            onToggle()
          }}
        >
          ›
        </span>
        <span className={cn('text-[12px]', selected ? 'text-foreground' : 'text-muted-foreground')}>
          primary
        </span>
        {dirtyCount > 0 && (
          <span className="font-mono text-[10px] text-amber-500" title="dirty repos">
            {dirtyCount}
          </span>
        )}
        <span className="ml-auto hidden shrink-0 items-center gap-1 group-hover:flex group-focus-within:flex">
          {AGENT_CLIS.map((agent) => (
            <button
              key={agent}
              className="rounded border border-border px-1 py-px font-mono text-[9px] text-muted-foreground hover:bg-accent hover:text-foreground"
              title={`Start ${agent} in Primary at the workspace root\n${workspace.path}`}
              onClick={(event) => {
                event.stopPropagation()
                void onSpawnAgent({ kind: 'primary' }, undefined, undefined, agent)
              }}
            >
              <span className="inline-flex items-center gap-1">
                <AgentLogo agent={agent} size={9} /> {agent}
              </span>
            </button>
          ))}
          <button
            className="rounded px-1 py-px font-mono text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground"
            title="Review changes across Primary checkouts"
            onClick={(event) => {
              event.stopPropagation()
              onSelect()
              openReviewTab(workspace.id, undefined, 'review · Primary')
            }}
          >
            review
          </button>
        </span>
      </div>

      {open && (
        <div className="ml-4 border-l border-border/40 pl-1.5">
          {workspace.repos.map((repo) => {
            const status = state.gitStatus[repo.id]
            const statusError = state.gitStatusErrors[repo.id]
            return (
              <div
                key={repo.id}
                role="button"
                tabIndex={0}
                className="group flex cursor-default items-center gap-2 rounded-md px-2 py-1 hover:bg-accent"
                onClick={() => {
                  onSelect()
                  openGitPanel(workspace.id, { repoId: repo.id })
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    onSelect()
                    openGitPanel(workspace.id, { repoId: repo.id })
                  }
                }}
                onDoubleClick={() => void onOpenTerminal(repo.id, repo.name)}
                title={`${repo.path}\nclick: source control · double-click: terminal`}
              >
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ background: repoColor(repo.name) }}
                />
                <span className="truncate text-[13px]">{repo.name}</span>
                {status?.branch && (
                  <span className="truncate font-mono text-[10px] text-muted-foreground">
                    {status.branch}
                  </span>
                )}
                {statusError && (
                  <span
                    className="shrink-0 text-[10px] font-semibold text-destructive"
                    title={`git status failed: ${statusError}`}
                  >
                    !
                  </span>
                )}
                {status?.dirty && (
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400/90"
                    title={plural(
                      status.staged.length + status.unstaged.length + status.untracked.length,
                      'changed file'
                    )}
                  />
                )}
                <span className="ml-auto hidden shrink-0 items-center gap-1 group-hover:flex group-focus-within:flex">
                  {AGENT_CLIS.map((agent) => (
                    <button
                      key={agent}
                      className="rounded border border-border px-1 py-px font-mono text-[9px] text-muted-foreground hover:bg-accent hover:text-foreground"
                      title={`Start ${agent} in the Primary checkout\n${repo.path}`}
                      onClick={(event) => {
                        event.stopPropagation()
                        void onSpawnAgent({ kind: 'primary' }, repo.id, repo.name, agent)
                      }}
                    >
                      <AgentLogo agent={agent} size={9} />
                    </button>
                  ))}
                  <span className="font-mono text-[10px] text-muted-foreground">{repo.role}</span>
                </span>
                <button
                  className="hidden shrink-0 rounded px-1 py-px font-mono text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground group-hover:inline group-focus-within:inline"
                  title="Open this repo in Finder or a configured app"
                  onClick={(e) => {
                    e.stopPropagation()
                    setOpenMenu({ path: repo.path, anchor: e.currentTarget.getBoundingClientRect() })
                  }}
                >
                  ⋯
                </button>
              </div>
            )
          })}
          {openMenu && (
            <OpenInMenu
              path={openMenu.path}
              anchor={openMenu.anchor}
              onClose={() => setOpenMenu(null)}
            />
          )}

          {workspace.repos.length === 0 && (
            <p className="px-2 py-1 text-xs text-muted-foreground">no repos registered</p>
          )}

          {unresolvedDuplicates > 0 && (
            <div className="mx-1 mt-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-400">
              {unresolvedDuplicates} duplicate candidate{unresolvedDuplicates > 1 ? 's' : ''}
            </div>
          )}

          {detected.length > 0 && (
            <div className="mt-1">
              <button
                className="flex w-full items-center gap-1 px-2 py-0.5 text-[11px] text-muted-foreground hover:text-foreground"
                onClick={() => setShowDetected((v) => !v)}
              >
                <span
                  className={cn(
                    'font-mono text-[10px] transition-transform',
                    showDetected && 'rotate-90'
                  )}
                >
                  ›
                </span>
                {showDetected
                  ? 'detected (unregistered)'
                  : `${detected.length} detected repo${detected.length > 1 ? 's' : ''} hidden`}
              </button>
              {showDetected &&
                detected.map((d) => (
                  <div
                    key={d.path}
                    role="group"
                    tabIndex={0}
                    title={`${d.path} — focus reveals the register action`}
                    className="group flex items-center gap-2 rounded-md px-2 py-0.5 hover:bg-accent"
                  >
                    <span className="h-2 w-2 shrink-0 rounded-full border border-muted-foreground/40" />
                    <span className="ignored-entry truncate font-mono text-xs" title={d.path}>
                      {d.name}
                    </span>
                    <button
                      className="ml-auto hidden shrink-0 rounded bg-primary px-1.5 py-px text-[10px] font-medium text-primary-foreground group-hover:inline group-focus-within:inline"
                      onClick={() =>
                        void window.gris.invoke('repo:register', {
                          workspaceId: workspace.id,
                          path: d.path
                        })
                      }
                    >
                      register
                    </button>
                  </div>
                ))}
            </div>
          )}

          {!workspace.rootRepoId && isActive && (
            <button
              className="mx-1 mt-1 w-[calc(100%-0.5rem)] rounded-md border border-border px-2 py-1 text-left text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
              onClick={() =>
                void window.gris.invoke('repo:register', {
                  workspaceId: workspace.id,
                  path: workspace.path,
                  role: 'root'
                })
              }
            >
              register root repo
            </button>
          )}
        </div>
      )}
    </div>
  )
}

/** One active task: aggregate status, quick actions, per-repo worktree rows. */
function TaskNode({
  workspace,
  state,
  task,
  selected,
  open,
  onToggle,
  onSelect,
  onOpenTerminal,
  onSpawnAgent
}: {
  workspace: WorkspaceRoot
  state: AppState
  task: TaskRecord
  selected: boolean
  open: boolean
  onToggle: () => void
  onSelect: () => void
  onOpenTerminal: (repoId: string, repoName: string, taskId?: string) => Promise<void>
  onSpawnAgent: (
    scope: AgentScope,
    repoId: string | undefined,
    repoName: string | undefined,
    agent: AgentCli
  ) => Promise<void>
}): React.JSX.Element {
  const anyFailed = task.worktrees.some((wt) => wt.setupState === 'failed')
  const anyPending = task.worktrees.some((wt) => wt.setupState === 'pending')
  const anyReady = task.worktrees.some((wt) => wt.setupState === 'ready')
  const [taskMenu, setTaskMenu] = useState<DOMRect | null>(null)
  const [openMenu, setOpenMenu] = useState<{ path: string; anchor: DOMRect } | null>(null)

  return (
    <div className="mb-0.5">
      <div
        role="button"
        tabIndex={0}
        className={cn(
          'group flex cursor-default items-center gap-1.5 rounded-md px-1.5 py-1',
          selected ? 'bg-accent' : 'hover:bg-accent/60'
        )}
        onClick={() => (selected ? onToggle() : onSelect())}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            if (selected) onToggle()
            else onSelect()
          }
        }}
        title={`${task.title}\n${workspace.worktreesDir}/${task.slug}/\nclick: make this the working context`}
      >
        <span
          className={cn(
            'w-3 shrink-0 text-center font-mono text-[10px] text-muted-foreground transition-transform hover:text-foreground',
            open && 'rotate-90'
          )}
          onClick={(e) => {
            e.stopPropagation()
            onToggle()
          }}
        >
          ›
        </span>
        <span
          className={cn(
            'inline-block h-2 w-2 shrink-0 rounded-full',
            anyFailed ? 'bg-destructive' : anyPending ? 'bg-amber-500' : 'bg-emerald-500'
          )}
          title={anyFailed ? 'a worktree failed' : anyPending ? 'setup pending' : 'all ready'}
        />
        <span
          className={cn('truncate font-mono text-[12px]', !selected && 'text-muted-foreground')}
        >
          {task.slug}
        </span>
        <span className="ml-auto hidden shrink-0 items-center gap-1 group-hover:flex group-focus-within:flex">
          {anyReady &&
            AGENT_CLIS.map((agent) => (
              <button
                key={agent}
                className="rounded border border-border px-1 py-px font-mono text-[9px] text-muted-foreground hover:bg-accent hover:text-foreground"
                title={`Start ${agent} at the task root — multi-repo scope, ${agentLaunchDescription(agent)}\n${task.effectiveRootPath}`}
                onClick={(e) => {
                  e.stopPropagation()
                  void onSpawnAgent({ kind: 'task', taskId: task.id }, undefined, undefined, agent)
                }}
              >
                <span className="inline-flex items-center gap-1">
                  <AgentLogo agent={agent} size={9} /> {agent}
                </span>
              </button>
            ))}
          <button
            className="rounded px-1 py-px font-mono text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground"
            title={`Task actions — review, open, or remove worktrees\n${task.effectiveRootPath}`}
            aria-label={`Actions for ${task.slug}`}
            aria-haspopup="dialog"
            aria-expanded={taskMenu !== null}
            onClick={(e) => {
              e.stopPropagation()
              setTaskMenu(e.currentTarget.getBoundingClientRect())
            }}
          >
            ⋯
          </button>
        </span>
      </div>

      {taskMenu && (
        <TaskActionsMenu
          workspace={workspace}
          task={task}
          anchor={taskMenu}
          onReview={() => {
            onSelect()
            openReviewTab(workspace.id, task.id, `review · ${task.slug}`)
          }}
          onFinish={() => {
            onSelect()
            openFinishTaskTab(workspace.id, task.id, `finish · ${task.slug}`)
          }}
          onClose={() => setTaskMenu(null)}
        />
      )}

      {open && (
        <div className="ml-4 border-l border-border/40 pl-1.5">
          {task.worktrees.map((worktree) => {
            const repo = workspace.repos.find((r) => r.id === worktree.repoId)
            const repoName = repo?.name ?? worktree.repoId
            const dirty = !!state.worktreeGitStatus[worktree.id]?.dirty
            const ready = worktree.setupState === 'ready'
            return (
              <div
                key={worktree.id}
                className="group/wt flex cursor-default items-center gap-2 rounded-md px-2 py-1 hover:bg-accent"
                onClick={() => {
                  if (!ready) return
                  onSelect()
                  openGitPanel(workspace.id, {
                    repoId: worktree.repoId,
                    worktreeId: worktree.id
                  })
                }}
                onDoubleClick={() => ready && void onOpenTerminal(worktree.repoId, repoName, task.id)}
                title={`${worktree.path}\n${worktree.branch}${
                  worktree.setupError ? `\n${worktree.setupError}` : ''
                }${ready ? '\nclick: source control · double-click: terminal' : ''}`}
              >
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ background: repoColor(repoName) }}
                />
                <span className="truncate text-[12px]">{repoName}</span>
                {dirty && (
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400/90"
                    title="dirty"
                  />
                )}
                <span className="ml-auto flex shrink-0 items-center gap-1">
                  {ready &&
                    AGENT_CLIS.map((agent) => (
                      <button
                        key={agent}
                        className="hidden rounded border border-border px-1 py-px font-mono text-[9px] text-muted-foreground hover:bg-accent hover:text-foreground group-hover/wt:inline"
                        title={`Start ${agent} in this worktree — ${agentLaunchDescription(agent)}`}
                        onClick={(e) => {
                          e.stopPropagation()
                            void onSpawnAgent(
                              { kind: 'task', taskId: task.id },
                              worktree.repoId,
                              repoName,
                              agent
                            )
                        }}
                      >
                        <span className="inline-flex items-center gap-1">
                          <AgentLogo agent={agent} size={9} /> {agent}
                        </span>
                      </button>
                    ))}
                  {ready && (
                    <button
                      className="hidden rounded px-1 py-px font-mono text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground group-hover/wt:inline"
                      title="Open this worktree in Finder or a configured app"
                      onClick={(e) => {
                        e.stopPropagation()
                        setOpenMenu({
                          path: worktree.path,
                          anchor: e.currentTarget.getBoundingClientRect()
                        })
                      }}
                    >
                      <Ellipsis size={12} />
                    </button>
                  )}
                  <Chip
                    variant={
                      worktree.setupState === 'ready'
                        ? 'ok'
                        : worktree.setupState === 'failed'
                          ? 'danger'
                          : 'pending'
                    }
                  >
                    {worktree.origin === 'attached' ? 'attached' : worktree.setupState}
                  </Chip>
                </span>
              </div>
            )
          })}
        </div>
      )}
      {openMenu && (
        <OpenInMenu
          path={openMenu.path}
          anchor={openMenu.anchor}
          onClose={() => setOpenMenu(null)}
        />
      )}
    </div>
  )
}
