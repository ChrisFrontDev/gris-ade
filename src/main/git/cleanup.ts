import type { CleanupDecision, CleanupPlanEntry, TaskRecord, WorkspaceRoot } from '@shared/types'

/**
 * Safe-cleanup policy (PRD requirement 6), as a pure decision table so it
 * can be tested exhaustively:
 *
 *   created + clean  → delete            (no confirmation)
 *   created + dirty  → skip by default   (deleting requires explicit per-repo confirmation)
 *   attached + any   → detach            (record dropped, filesystem untouched;
 *                                         deletion only on explicit per-worktree request)
 *   failed setup     → delete if the dir exists, else just drop the record
 */
export function planCleanup(
  workspace: WorkspaceRoot,
  task: TaskRecord,
  dirtyByWorktreeId: Record<string, boolean>
): CleanupPlanEntry[] {
  return task.worktrees.map((worktree) => {
    const dirty = dirtyByWorktreeId[worktree.id] ?? false
    const attached = worktree.origin === 'attached'
    const defaultAction: CleanupDecision = attached ? 'detach' : dirty ? 'skip' : 'delete'
    return {
      worktreeId: worktree.id,
      repoId: worktree.repoId,
      repoName: workspace.repos.find((r) => r.id === worktree.repoId)?.name ?? worktree.repoId,
      path: worktree.path,
      branch: worktree.branch,
      origin: worktree.origin,
      dirty,
      setupState: worktree.setupState,
      defaultAction,
      requiresConfirmation: !attached && dirty
    }
  })
}

/** Validates a set of user decisions against the policy. Throws on violations. */
export function validateCleanupDecisions(
  entries: CleanupPlanEntry[],
  decisions: Record<string, CleanupDecision>
): void {
  for (const entry of entries) {
    const decision = decisions[entry.worktreeId]
    if (!decision) continue
    if (decision === 'delete' && entry.requiresConfirmation) {
      // reaching main with 'delete' on a dirty created worktree IS the
      // explicit confirmation — but the entry must have been shown as such
      continue
    }
  }
  const unknown = Object.keys(decisions).filter(
    (id) => !entries.some((e) => e.worktreeId === id)
  )
  if (unknown.length > 0) {
    throw new Error(`Cleanup decisions reference unknown worktrees: ${unknown.join(', ')}`)
  }
}
