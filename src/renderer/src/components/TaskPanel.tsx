import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { PendingRemoteOp, TaskRecord, WorkspaceRoot } from '@shared/types'
import { cn } from '@/lib/utils'
import { useAppState } from '../store'
import { openFinishTaskTab, openGitPanel, openReviewTab, openTerminalTab } from '../uiStore'
import { AgentLogo } from './AgentLogo'
import { BranchPicker } from './BranchPicker'
import { Chip } from './Chip'
import { CleanupDialog } from './CleanupDialog'
import { OpenInMenu } from './OpenInMenu'

/** Pending remote-operation approvals for one task. The main process
 *  watches the audit log and pushes state.pendingRemoteOps — no polling here. */
function RemoteRequests({
  workspace,
  task
}: {
  workspace: WorkspaceRoot
  task: TaskRecord
}): React.JSX.Element | null {
  const state = useAppState()
  const [busy, setBusy] = useState<string | null>(null)
  const ops = (state?.pendingRemoteOps ?? []).filter(
    (op) => op.scope.kind === 'task' && op.scope.taskId === task.id
  )

  if (ops.length === 0) return null

  async function approve(op: PendingRemoteOp): Promise<void> {
    setBusy(op.ts + op.command)
    try {
      await window.gris.invoke('agent:approveRemote', {
        workspaceId: workspace.id,
        scope: { kind: 'task', taskId: task.id },
        op: { ts: op.ts, command: op.command, cwd: op.cwd }
      })
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="mt-2 rounded-md border border-amber-500/30 bg-amber-500/5 p-2">
      <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-amber-400">
        Remote requests — an agent asked to run these
      </p>
      <ul className="space-y-1">
        {ops.map((op) => {
          const worktree = task.worktrees.find((wt) => wt.path === op.cwd)
          const repo = workspace.repos.find((r) => r.id === worktree?.repoId)
          return (
            <li key={op.ts + op.command} className="flex items-center gap-2 text-xs">
              <span className="font-mono text-foreground/90">{op.command}</span>
              <span className="truncate font-mono text-[10px] text-muted-foreground" title={op.cwd}>
                {repo?.name ?? op.cwd}
              </span>
              <button
                className="ml-auto shrink-0 rounded bg-amber-500/90 px-2 py-0.5 text-[11px] font-medium text-black hover:bg-amber-400 disabled:opacity-40"
                disabled={busy !== null}
                onClick={() => void approve(op)}
              >
                {busy === op.ts + op.command ? 'running…' : 'approve & run once'}
              </button>
            </li>
          )
        })}
      </ul>
      <p className="mt-1 text-[10px] text-muted-foreground">
        Approved commands run once through the audited shim; output appears in the command panel
        below.
      </p>
    </div>
  )
}

/** Active tasks with per-repo worktree state, retry for failures, cleanup. */
export function TaskPanel({ workspace }: { workspace: WorkspaceRoot }): React.JSX.Element | null {
  const [cleanupTask, setCleanupTask] = useState<TaskRecord | null>(null)
  const [renaming, setRenaming] = useState<{ worktreeId: string; value: string } | null>(null)
  const [renameError, setRenameError] = useState<string | null>(null)
  const [pickingBase, setPickingBase] = useState<{ worktreeId: string; anchor: DOMRect } | null>(
    null
  )
  const [openMenu, setOpenMenu] = useState<{ path: string; anchor: DOMRect } | null>(null)
  const active = workspace.tasks.filter((t) => t.status === 'active')
  if (active.length === 0) return null

  async function commitRename(taskId: string): Promise<void> {
    if (!renaming) return
    try {
      await window.gris.invoke('worktree:renameBranch', {
        workspaceId: workspace.id,
        taskId,
        worktreeId: renaming.worktreeId,
        branch: renaming.value.trim()
      })
      setRenaming(null)
      setRenameError(null)
    } catch (e) {
      setRenameError(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <div className="space-y-3">
      {active.map((task) => (
        <div key={task.id} className="rounded-lg border border-border p-4">
          <div className="mb-2 flex items-center justify-between">
            <div>
              <h3 className="text-[15px] font-semibold">{task.title}</h3>
              <p className="font-mono text-xs text-muted-foreground">
                {workspace.worktreesDir}/{task.slug}/ · effective root:{' '}
                {task.effectiveRootPath === workspace.path ? 'workspace root' : 'root task worktree'}
                {task.setupDurationMs !== undefined && (
                  <span title="linked worktree set creation time (PRD setup-time metric)">
                    {' '}
                    · set up in {(task.setupDurationMs / 1000).toFixed(1)}s
                  </span>
                )}
              </p>
            </div>
            <div className="flex gap-2">
              <button
                className="rounded-md bg-primary px-3 py-1 text-xs font-medium text-primary-foreground hover:opacity-90"
                onClick={() => {
                  void window.gris.invoke('task:setActive', {
                    workspaceId: workspace.id,
                    taskId: task.id
                  })
                  openFinishTaskTab(workspace.id, task.id, `finish · ${task.slug}`)
                }}
              >
                Finish…
              </button>
              <button
                className="rounded-md border border-border px-3 py-1 text-xs hover:bg-accent"
                onClick={() => {
                  void window.gris.invoke('task:setActive', {
                    workspaceId: workspace.id,
                    taskId: task.id
                  })
                  openReviewTab(workspace.id, task.id, `review · ${task.slug}`)
                }}
              >
                Review
              </button>
              <button
                className="rounded-md border border-border px-3 py-1 text-xs hover:bg-accent"
                onClick={() => setCleanupTask(task)}
              >
                Clean up…
              </button>
            </div>
          </div>
          {renameError && (
            <p className="mb-1 rounded bg-destructive/10 px-2 py-1 text-[11px] text-destructive">
              {renameError}
            </p>
          )}
          <RemoteRequests workspace={workspace} task={task} />
          <ul className="mt-1 space-y-1">
            {task.worktrees.map((worktree) => {
              const repo = workspace.repos.find((r) => r.id === worktree.repoId)
              return (
                <li key={worktree.id} className="group/wt flex items-center gap-2 text-xs">
                  <span
                    className={cn(
                      'inline-block h-2 w-2 rounded-full',
                      worktree.setupState === 'ready' && 'bg-emerald-500',
                      worktree.setupState === 'failed' && 'bg-destructive',
                      worktree.setupState === 'pending' && 'bg-amber-500'
                    )}
                  />
                  <span className="font-medium">{repo?.name ?? worktree.repoId}</span>
                  {renaming?.worktreeId === worktree.id ? (
                    <input
                      autoFocus
                      className="rounded border border-input bg-background/60 px-1 py-0.5 font-mono text-[11px]"
                      value={renaming.value}
                      onChange={(e) => setRenaming({ worktreeId: worktree.id, value: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void commitRename(task.id)
                        if (e.key === 'Escape') {
                          setRenaming(null)
                          setRenameError(null)
                        }
                      }}
                      onBlur={() => {
                        setRenaming(null)
                        setRenameError(null)
                      }}
                    />
                  ) : (
                    <span className="font-mono text-muted-foreground">
                      {worktree.branch}
                      <button
                        className={cn(
                          'rounded px-0.5 text-muted-foreground/60',
                          worktree.setupState === 'ready' &&
                            'hover:bg-accent hover:text-foreground'
                        )}
                        disabled={worktree.setupState !== 'ready'}
                        title="base ref — reviews diff against merge-base(base, HEAD); click to change"
                        onClick={(e) =>
                          setPickingBase({
                            worktreeId: worktree.id,
                            anchor: e.currentTarget.getBoundingClientRect()
                          })
                        }
                      >
                        {' '}
                        ← {worktree.baseRef ?? repo?.baseBranch ?? 'main'}
                      </button>
                    </span>
                  )}
                  {pickingBase?.worktreeId === worktree.id && (
                    <BranchPicker
                      target={{
                        workspaceId: workspace.id,
                        repoId: worktree.repoId,
                        worktreeId: worktree.id
                      }}
                      current={worktree.baseRef ?? repo?.baseBranch ?? 'main'}
                      anchor={pickingBase.anchor}
                      onPick={async (ref) => {
                        await window.gris.invoke('worktree:setBaseRef', {
                          workspaceId: workspace.id,
                          taskId: task.id,
                          worktreeId: worktree.id,
                          baseRef: ref
                        })
                      }}
                      onClose={() => setPickingBase(null)}
                    />
                  )}
                  {worktree.origin === 'created' && worktree.setupState === 'ready' && !renaming && (
                    <button
                      className="hidden shrink-0 rounded border border-border px-1 py-0.5 text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground group-hover/wt:inline"
                      title="Rename task branch"
                      onClick={() => setRenaming({ worktreeId: worktree.id, value: worktree.branch })}
                    >
                      rename
                    </button>
                  )}
                  {worktree.setupState === 'ready' && (
                    <>
                      <button
                        className="hidden shrink-0 rounded border border-border px-1 py-0.5 text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground group-hover/wt:inline"
                        title="Open this worktree in Finder or a configured app"
                        onClick={(e) =>
                          setOpenMenu({
                            path: worktree.path,
                            anchor: e.currentTarget.getBoundingClientRect()
                          })
                        }
                      >
                        <span className="inline-flex items-center gap-0.5">
                          open <ChevronDown size={10} />
                        </span>
                      </button>
                      <button
                        className="hidden shrink-0 rounded border border-border px-1 py-0.5 text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground group-hover/wt:inline"
                        title="Stage, commit and push this worktree in source control"
                        onClick={() => {
                          void window.gris.invoke('task:setActive', {
                            workspaceId: workspace.id,
                            taskId: task.id
                          })
                          openGitPanel(workspace.id, {
                            repoId: worktree.repoId,
                            worktreeId: worktree.id
                          })
                        }}
                      >
                        commit
                      </button>
                    </>
                  )}
                  <Chip
                    title={
                      worktree.origin === 'created'
                        ? 'worktree created for this task'
                        : 'existing checkout attached to this task'
                    }
                  >
                    {worktree.origin}
                  </Chip>
                  {worktree.setupState === 'ready' &&
                    (['claude', 'codex'] as const).map((agent) => (
                      <button
                        key={agent}
                        className="shrink-0 rounded border border-border px-1.5 py-0.5 hover:bg-accent"
                        title={
                          agent === 'claude'
                            ? 'Start claude in this worktree — permissions bypassed by default; the audited git shim and cwd scoping are the guardrails'
                            : 'Start codex in this worktree — relies on cwd scoping, your own AGENTS.md (if any) and the audited git shim'
                        }
                        onClick={() => {
                          void window.gris.invoke('task:setActive', {
                            workspaceId: workspace.id,
                            taskId: task.id
                          })
                          void window.gris
                            .invoke('agent:spawn', {
                              workspaceId: workspace.id,
                              scope: { kind: 'task', taskId: task.id },
                              repoId: worktree.repoId,
                              agent
                            })
                            .then((session) =>
                              openTerminalTab(
                                workspace.id,
                                { ...session, repoName: repo?.name, agent },
                                task.id
                              )
                            )
                        }}
                      >
                        <span className="inline-flex items-center gap-1">
                          <AgentLogo agent={agent} size={10} /> {agent}
                        </span>
                      </button>
                    ))}
                  {worktree.setupState === 'failed' && (
                    <>
                      <span className="truncate text-destructive" title={worktree.setupError}>
                        {worktree.setupError}
                      </span>
                      <button
                        className="shrink-0 rounded border border-border px-1.5 py-0.5 hover:bg-accent"
                        onClick={() =>
                          void window.gris.invoke('task:retryWorktree', {
                            workspaceId: workspace.id,
                            taskId: task.id,
                            worktreeId: worktree.id,
                            spec: {
                              repoId: worktree.repoId,
                              branch: worktree.branch,
                              baseRef: repo?.baseBranch ?? 'main',
                              action: 'create'
                            }
                          })
                        }
                      >
                        retry
                      </button>
                      <button
                        className="shrink-0 rounded border border-border px-1.5 py-0.5 hover:bg-accent"
                        onClick={() =>
                          void window.gris.invoke('task:retryWorktree', {
                            workspaceId: workspace.id,
                            taskId: task.id,
                            worktreeId: worktree.id,
                            spec: {
                              repoId: worktree.repoId,
                              branch: worktree.branch,
                              baseRef: repo?.baseBranch ?? 'main',
                              action: 'reuse-branch'
                            }
                          })
                        }
                      >
                        reuse branch
                      </button>
                    </>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      ))}
      {openMenu && (
        <OpenInMenu path={openMenu.path} anchor={openMenu.anchor} onClose={() => setOpenMenu(null)} />
      )}
      {cleanupTask && (
        <CleanupDialog
          workspace={workspace}
          task={cleanupTask}
          onClose={() => setCleanupTask(null)}
        />
      )}
    </div>
  )
}
