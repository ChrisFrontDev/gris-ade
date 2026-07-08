import { useState } from 'react'
import type { AppState, TaskRecord, WorkspaceRoot } from '@shared/types'
import { cn } from '@/lib/utils'
import { repoColor } from '@/lib/repoHue'
import { openGitPanel, openMissionControl, openReviewTab, openTerminalTab } from '../uiStore'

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
    <aside className="flex w-64 shrink-0 flex-col border-r border-border bg-panel/60">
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
              className="rounded px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
              title="Mission control — everything happening across workspaces (⌘⇧M)"
              onClick={openMissionControl}
            >
              ◎
            </button>
            <button
              className="rounded px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
              title="New task with linked worktrees (active workspace)"
              onClick={onNewTask}
            >
              + task
            </button>
            <button
              className="rounded px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
              title="Add workspace…"
              onClick={() => void window.gris.invoke('workspace:pickAndAdd', undefined)}
            >
              ⊕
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
            />
          )
        })}

        {state.workspaces.length === 0 && (
          <p className="px-2 py-2 text-xs text-muted-foreground">No workspaces yet.</p>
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
  onChevron
}: {
  workspace: WorkspaceRoot
  state: AppState
  isActive: boolean
  expanded: boolean
  onSelect: () => void
  onChevron: () => void
}): React.JSX.Element {
  /** per-node expand overrides; without one, active-workspace nodes are open */
  const [nodeOverrides, setNodeOverrides] = useState<Record<string, boolean>>({})
  const activeTasks = [...workspace.tasks].reverse().filter((t) => t.status === 'active')

  const isNodeOpen = (key: string): boolean => nodeOverrides[key] ?? isActive
  const toggleNode = (key: string): void =>
    setNodeOverrides((prev) => ({ ...prev, [key]: !isNodeOpen(key) }))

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
    openTerminalTab(workspace.id, { ...session, repoName })
  }

  async function spawnAgent(
    taskId: string,
    repoId: string,
    repoName: string,
    agent: 'claude' | 'codex'
  ): Promise<void> {
    const session = await window.gris.invoke('agent:spawn', {
      workspaceId: workspace.id,
      taskId,
      repoId,
      agent
    })
    openTerminalTab(workspace.id, { ...session, repoName })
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
        <span className="ml-auto font-mono text-[10px] text-muted-foreground/70">
          {activeTasks.length > 0 && `${activeTasks.length}t · `}
          {workspace.repos.length}r
        </span>
      </div>

      {expanded && (
        <div className="ml-2 border-l border-border/60 pl-1.5">
          <PrimaryGroup
            workspace={workspace}
            state={state}
            isActive={isActive}
            open={isNodeOpen(`primary:${workspace.id}`)}
            onToggle={() => toggleNode(`primary:${workspace.id}`)}
            onOpenTerminal={openScopedTerminal}
          />

          {activeTasks.map((task) => (
            <TaskNode
              key={task.id}
              workspace={workspace}
              state={state}
              task={task}
              open={isNodeOpen(`task:${task.id}`)}
              onToggle={() => toggleNode(`task:${task.id}`)}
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
  open,
  onToggle,
  onOpenTerminal
}: {
  workspace: WorkspaceRoot
  state: AppState
  isActive: boolean
  open: boolean
  onToggle: () => void
  onOpenTerminal: (repoId: string, repoName: string) => Promise<void>
}): React.JSX.Element {
  const [showDetected, setShowDetected] = useState(false)
  const detected = workspace.detectedUnregistered
  const unresolvedDuplicates = workspace.duplicateGroups.filter((g) => !g.resolution).length
  const dirtyCount = workspace.repos.filter((r) => state.gitStatus[r.id]?.dirty).length

  return (
    <div className="mb-0.5">
      <button
        className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left hover:bg-accent"
        onClick={onToggle}
      >
        <span
          className={cn(
            'w-3 shrink-0 text-center font-mono text-[10px] text-muted-foreground transition-transform',
            open && 'rotate-90'
          )}
        >
          ›
        </span>
        <span className="text-[12px] text-muted-foreground">primary</span>
        {dirtyCount > 0 && (
          <span className="font-mono text-[10px] text-amber-500" title="dirty repos">
            {dirtyCount}
          </span>
        )}
      </button>

      {open && (
        <div className="ml-2 border-l border-border/40 pl-1">
          {workspace.repos.map((repo) => {
            const status = state.gitStatus[repo.id]
            return (
              <div
                key={repo.id}
                className="group flex cursor-default items-center gap-2 rounded-md px-2 py-1 hover:bg-accent"
                onClick={() => openGitPanel(workspace.id, { repoId: repo.id })}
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
                {status?.dirty && (
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400/90"
                    title="dirty"
                  />
                )}
                <span className="ml-auto hidden font-mono text-[10px] text-muted-foreground group-hover:inline">
                  {repo.role}
                </span>
              </div>
            )
          })}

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
                    className="group flex items-center gap-2 rounded-md px-2 py-0.5 hover:bg-accent"
                  >
                    <span className="h-2 w-2 shrink-0 rounded-full border border-muted-foreground/40" />
                    <span className="ignored-entry truncate font-mono text-xs" title={d.path}>
                      {d.name}
                    </span>
                    <button
                      className="ml-auto hidden shrink-0 rounded bg-primary px-1.5 py-px text-[10px] font-medium text-primary-foreground group-hover:inline"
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
  open,
  onToggle,
  onOpenTerminal,
  onSpawnAgent
}: {
  workspace: WorkspaceRoot
  state: AppState
  task: TaskRecord
  open: boolean
  onToggle: () => void
  onOpenTerminal: (repoId: string, repoName: string, taskId?: string) => Promise<void>
  onSpawnAgent: (
    taskId: string,
    repoId: string,
    repoName: string,
    agent: 'claude' | 'codex'
  ) => Promise<void>
}): React.JSX.Element {
  const anyFailed = task.worktrees.some((wt) => wt.setupState === 'failed')
  const anyPending = task.worktrees.some((wt) => wt.setupState === 'pending')

  return (
    <div className="mb-0.5">
      <div
        className="group flex cursor-default items-center gap-1.5 rounded-md px-1.5 py-1 hover:bg-accent"
        onClick={onToggle}
        title={`${task.title}\n${workspace.worktreesDir}/${task.slug}/`}
      >
        <span
          className={cn(
            'w-3 shrink-0 text-center font-mono text-[10px] text-muted-foreground transition-transform',
            open && 'rotate-90'
          )}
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
        <span className="truncate font-mono text-[12px]">{task.slug}</span>
        <span className="ml-auto hidden shrink-0 items-center gap-1 group-hover:flex">
          <button
            className="rounded border border-border px-1 py-px text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground"
            title="Review this task's diffs"
            onClick={(e) => {
              e.stopPropagation()
              openReviewTab(workspace.id, task.id, `review · ${task.slug}`)
            }}
          >
            review
          </button>
          <button
            className="rounded border border-border px-1 py-px text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground"
            title="Open source control in this task's scope"
            onClick={(e) => {
              e.stopPropagation()
              const first = task.worktrees.find((wt) => wt.setupState === 'ready')
              openGitPanel(workspace.id, {
                repoId: first?.repoId ?? workspace.repos[0]?.id ?? '',
                worktreeId: first?.id,
                taskId: task.id
              })
            }}
          >
            git
          </button>
        </span>
      </div>

      {open && (
        <div className="ml-2 border-l border-border/40 pl-1">
          {task.worktrees.map((worktree) => {
            const repo = workspace.repos.find((r) => r.id === worktree.repoId)
            const repoName = repo?.name ?? worktree.repoId
            const dirty = !!state.worktreeGitStatus[worktree.id]?.dirty
            const ready = worktree.setupState === 'ready'
            return (
              <div
                key={worktree.id}
                className="group/wt flex cursor-default items-center gap-2 rounded-md px-2 py-1 hover:bg-accent"
                onClick={() =>
                  ready &&
                  openGitPanel(workspace.id, {
                    repoId: worktree.repoId,
                    worktreeId: worktree.id,
                    taskId: task.id
                  })
                }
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
                    (['claude', 'codex'] as const).map((agent) => (
                      <button
                        key={agent}
                        className="hidden rounded border border-border px-1 py-px font-mono text-[9px] text-muted-foreground hover:bg-accent hover:text-foreground group-hover/wt:inline"
                        title={
                          agent === 'claude'
                            ? 'Start claude in this worktree (settings-enforced boundaries, audited, remote git blocked)'
                            : "Start codex in this worktree — enforcement is ADVISORY: codex relies on cwd scoping, AGENTS.md and the audited git shim"
                        }
                        onClick={(e) => {
                          e.stopPropagation()
                          void onSpawnAgent(task.id, worktree.repoId, repoName, agent)
                        }}
                      >
                        ▶ {agent}
                      </button>
                    ))}
                  <span
                    className={cn(
                      'rounded px-1 py-px font-mono text-[9px] uppercase',
                      worktree.setupState === 'ready' && 'bg-emerald-500/15 text-emerald-400',
                      worktree.setupState === 'failed' && 'bg-destructive/20 text-destructive',
                      worktree.setupState === 'pending' && 'bg-amber-500/15 text-amber-400'
                    )}
                  >
                    {worktree.origin === 'attached' ? 'attached' : worktree.setupState}
                  </span>
                </span>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
