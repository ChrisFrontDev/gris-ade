import { useEffect, useState } from 'react'
import type { CleanupDecision, CleanupPlanEntry, TaskRecord, WorkspaceRoot } from '@shared/types'
import { cn } from '@/lib/utils'
import { Chip } from './Chip'

const ACTION_LABEL: Record<CleanupDecision, string> = {
  delete: 'delete worktree',
  detach: 'detach (keep files)',
  skip: 'keep'
}

/**
 * Safe cleanup (PRD req 6): every row shows exactly what will happen.
 * Dirty created worktrees default to 'keep' and turn destructive only via
 * an explicit per-row decision. Attached worktrees detach, never delete,
 * unless the user explicitly says otherwise.
 */
export function CleanupDialog({
  workspace,
  task,
  onClose
}: {
  workspace: WorkspaceRoot
  task: TaskRecord
  onClose: () => void
}): React.JSX.Element {
  const [entries, setEntries] = useState<CleanupPlanEntry[] | null>(null)
  const [decisions, setDecisions] = useState<Record<string, CleanupDecision>>({})
  const [deleteBranches, setDeleteBranches] = useState(false)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      // never dismiss mid-mutation: a half-applied cleanup must stay visible
      if (event.key === 'Escape' && !running) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, running])

  useEffect(() => {
    void window.gris
      .invoke('task:cleanupPlan', { workspaceId: workspace.id, taskId: task.id })
      .then(({ entries }) => {
        setEntries(entries)
        setDecisions(Object.fromEntries(entries.map((e) => [e.worktreeId, e.defaultAction])))
      })
      .catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : String(cause))
      })
  }, [workspace.id, task.id])

  async function execute(): Promise<void> {
    setRunning(true)
    setError(null)
    try {
      await window.gris.invoke('task:cleanup', {
        workspaceId: workspace.id,
        taskId: task.id,
        decisions,
        deleteBranches
      })
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setRunning(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6">
      <div className="max-h-full w-[680px] overflow-y-auto rounded-xl border border-border bg-card p-5 shadow-2xl">
        <h2 className="mb-1 text-base font-semibold">Clean up task “{task.title}”</h2>
        <p className="mb-4 text-xs text-muted-foreground">
          Review what happens to each worktree. Nothing dirty is deleted without a per-repo
          decision.
        </p>

        {!entries ? (
          <p className="text-sm text-muted-foreground">
            {error ? 'Cleanup is blocked because worktree state could not be checked.' : 'Checking worktree state…'}
          </p>
        ) : (
          <div className="space-y-2">
            {entries.map((entry) => {
              const decision = decisions[entry.worktreeId]
              const destructive = decision === 'delete' && entry.dirty
              return (
                <div
                  key={entry.worktreeId}
                  className={cn(
                    'rounded-md border p-3',
                    destructive ? 'border-destructive/60 bg-destructive/5' : 'border-border'
                  )}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium">
                        {entry.repoName}
                        <span className="ml-2 font-mono text-xs text-muted-foreground">
                          {entry.branch}
                        </span>
                        <Chip className="ml-2">{entry.origin}</Chip>
                        {entry.dirty && (
                          <Chip variant="danger" className="ml-2">
                            dirty
                          </Chip>
                        )}
                      </p>
                      <p className="truncate font-mono text-xs text-muted-foreground">{entry.path}</p>
                    </div>
                    <select
                      className="shrink-0 rounded border border-input bg-transparent px-2 py-1 text-xs"
                      value={decision}
                      onChange={(e) =>
                        setDecisions((prev) => ({
                          ...prev,
                          [entry.worktreeId]: e.target.value as CleanupDecision
                        }))
                      }
                    >
                      {(['delete', 'detach', 'skip'] as const).map((action) => (
                        <option key={action} value={action}>
                          {ACTION_LABEL[action]}
                        </option>
                      ))}
                    </select>
                  </div>
                  {destructive && (
                    <p className="mt-2 text-xs text-destructive">
                      This worktree has uncommitted changes — deleting discards them permanently.
                    </p>
                  )}
                </div>
              )
            })}
          </div>
        )}

        <label className="mt-4 flex items-center gap-2 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={deleteBranches}
            onChange={(e) => setDeleteBranches(e.target.checked)}
          />
          Also delete task branches created by gris-ade
        </label>

        {error && <p className="mt-3 rounded bg-destructive/10 p-2 text-xs text-destructive">{error}</p>}

        <div className="mt-4 flex justify-end gap-2">
          <button
            className="rounded-md border border-border px-3 py-1.5 text-sm hover:bg-accent"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            className="rounded-md bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-40"
            disabled={!entries || running}
            onClick={() => void execute()}
          >
            {running ? 'Cleaning…' : 'Run cleanup'}
          </button>
        </div>
      </div>
    </div>
  )
}
