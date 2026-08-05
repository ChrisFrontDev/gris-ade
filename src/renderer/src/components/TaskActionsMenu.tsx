import { useEffect, useState } from 'react'
import type { CleanupPlanEntry, TaskRecord, WorkspaceRoot } from '@shared/types'
import { directTaskCleanup } from '@shared/taskCleanup'
import { cn } from '@/lib/utils'
import { OpenInMenu } from './OpenInMenu'

const row =
  'flex w-full items-center gap-2 rounded px-2 py-1 text-left text-[11px] hover:bg-accent disabled:pointer-events-none disabled:opacity-50'

/** Task-specific actions layered onto the generic Finder/app popover. */
export function TaskActionsMenu({
  workspace,
  task,
  anchor,
  onReview,
  onFinish,
  onClose
}: {
  workspace: WorkspaceRoot
  task: TaskRecord
  anchor: DOMRect
  onReview: () => void
  onFinish: () => void
  onClose: () => void
}): React.JSX.Element {
  const [entries, setEntries] = useState<CleanupPlanEntry[] | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void window.gris
      .invoke('task:cleanupPlan', { workspaceId: workspace.id, taskId: task.id })
      .then(({ entries: nextEntries }) => {
        if (!cancelled) setEntries(nextEntries)
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause))
      })
    return () => {
      cancelled = true
    }
  }, [workspace.id, task.id])

  const cleanup = entries ? directTaskCleanup(entries) : null
  const worktreeLabel = entries?.length === 1 ? 'worktree' : 'worktrees'
  const actionVerb = cleanup?.createdCount === 0 ? 'Detach' : 'Delete'
  const createdLabel = cleanup?.createdCount === 1 ? 'worktree' : 'worktrees'
  const attachedLabel = cleanup?.attachedCount === 1 ? 'worktree' : 'worktrees'
  const dirtyLabel = cleanup?.dirtyDeleteCount === 1 ? 'worktree has' : 'worktrees have'

  async function executeCleanup(): Promise<void> {
    if (!cleanup) return
    setRunning(true)
    setError(null)
    try {
      await window.gris.invoke('task:cleanup', {
        workspaceId: workspace.id,
        taskId: task.id,
        decisions: cleanup.decisions,
        deleteBranches: false
      })
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      setConfirmDelete(false)
    } finally {
      setRunning(false)
    }
  }

  return (
    <OpenInMenu
      path={task.effectiveRootPath}
      anchor={anchor}
      onClose={onClose}
      leadingActions={
        <>
          <button
            className={row}
            onClick={() => {
              onFinish()
              onClose()
            }}
          >
            Finish task…
          </button>
          <button
            className={row}
            onClick={() => {
              onReview()
              onClose()
            }}
          >
            Review changes
          </button>
        </>
      }
      trailingActions={
        <>
          {error && (
            <p className="mx-1 mb-1 rounded bg-destructive/10 px-1.5 py-1 text-[10px] text-destructive">
              {error}
            </p>
          )}
          <button
            className={cn(row, 'text-destructive hover:bg-destructive/15')}
            disabled={!entries || entries.length === 0 || running}
            title="Deletes Gris-created worktrees; externally attached worktrees are only detached"
            onClick={() => {
              if (!confirmDelete) {
                setConfirmDelete(true)
                return
              }
              void executeCleanup()
            }}
          >
            {!entries
              ? 'Checking worktrees…'
              : running
                ? 'Removing worktrees…'
                : confirmDelete
                  ? `⚠ Click again to ${actionVerb.toLowerCase()}`
                  : `✕ ${actionVerb} ${worktreeLabel}…`}
          </button>
          {confirmDelete && cleanup && (
            <div className="space-y-1 px-2 py-1 text-[10px] text-muted-foreground">
              {cleanup.createdCount > 0 && (
                <p>
                  Deletes {cleanup.createdCount} Gris-created {createdLabel} from disk.
                </p>
              )}
              {cleanup.attachedCount > 0 && (
                <p>
                  Detaches {cleanup.attachedCount} externally managed {attachedLabel}; files stay on
                  disk.
                </p>
              )}
              {cleanup.dirtyDeleteCount > 0 && (
                <p className="text-destructive">
                  {cleanup.dirtyDeleteCount} deleted {dirtyLabel} uncommitted changes.
                </p>
              )}
              <p>Task branches are preserved.</p>
            </div>
          )}
        </>
      }
    />
  )
}
