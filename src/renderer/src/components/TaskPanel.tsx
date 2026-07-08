import { useState } from 'react'
import type { TaskRecord, WorkspaceRoot } from '@shared/types'
import { cn } from '@/lib/utils'
import { openReviewTab, openTerminalTab } from '../uiStore'
import { CleanupDialog } from './CleanupDialog'

/** Active tasks with per-repo worktree state, retry for failures, cleanup. */
export function TaskPanel({ workspace }: { workspace: WorkspaceRoot }): React.JSX.Element | null {
  const [cleanupTask, setCleanupTask] = useState<TaskRecord | null>(null)
  const active = workspace.tasks.filter((t) => t.status === 'active')
  if (active.length === 0) return null

  return (
    <div className="space-y-3">
      {active.map((task) => (
        <div key={task.id} className="rounded-lg border border-border p-4">
          <div className="mb-2 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold">{task.title}</h3>
              <p className="font-mono text-xs text-muted-foreground">
                {workspace.worktreesDir}/{task.slug}/ · effective root:{' '}
                {task.effectiveRootPath === workspace.path ? 'workspace root' : 'root task worktree'}
              </p>
            </div>
            <div className="flex gap-2">
              <button
                className="rounded-md border border-border px-3 py-1 text-xs hover:bg-accent"
                onClick={() => openReviewTab(task.id, `review · ${task.slug}`)}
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
          <ul className="space-y-1">
            {task.worktrees.map((worktree) => {
              const repo = workspace.repos.find((r) => r.id === worktree.repoId)
              return (
                <li key={worktree.id} className="flex items-center gap-2 text-xs">
                  <span
                    className={cn(
                      'inline-block h-2 w-2 rounded-full',
                      worktree.setupState === 'ready' && 'bg-emerald-500',
                      worktree.setupState === 'failed' && 'bg-destructive',
                      worktree.setupState === 'pending' && 'bg-amber-500'
                    )}
                  />
                  <span className="font-medium">{repo?.name ?? worktree.repoId}</span>
                  <span className="font-mono text-muted-foreground">{worktree.branch}</span>
                  <span className="rounded bg-accent px-1 py-0.5 text-[10px] uppercase text-accent-foreground">
                    {worktree.origin}
                  </span>
                  {worktree.setupState === 'ready' &&
                    (['claude', 'codex'] as const).map((agent) => (
                      <button
                        key={agent}
                        className="shrink-0 rounded border border-border px-1.5 py-0.5 hover:bg-accent"
                        title={`Start ${agent} in this worktree (audited, remote git blocked)`}
                        onClick={() =>
                          void window.gris
                            .invoke('agent:spawn', {
                              workspaceId: workspace.id,
                              taskId: task.id,
                              repoId: worktree.repoId,
                              agent
                            })
                            .then((session) => openTerminalTab({ ...session, repoName: repo?.name }))
                        }
                      >
                        ▶ {agent}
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
