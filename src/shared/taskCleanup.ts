import type { CleanupDecision, CleanupPlanEntry } from './types'

export interface DirectTaskCleanup {
  decisions: Record<string, CleanupDecision>
  createdCount: number
  attachedCount: number
  dirtyDeleteCount: number
}

/**
 * Convert the task-menu shortcut into the same explicit per-worktree
 * decisions accepted by the full cleanup dialog. Gris-created worktrees are
 * deleted; externally managed worktrees are detached so their files survive.
 */
export function directTaskCleanup(entries: CleanupPlanEntry[]): DirectTaskCleanup {
  const decisions: Record<string, CleanupDecision> = {}
  let createdCount = 0
  let attachedCount = 0
  let dirtyDeleteCount = 0

  for (const entry of entries) {
    if (entry.origin === 'attached') {
      decisions[entry.worktreeId] = 'detach'
      attachedCount += 1
      continue
    }

    decisions[entry.worktreeId] = 'delete'
    createdCount += 1
    if (entry.dirty) dirtyDeleteCount += 1
  }

  return { decisions, createdCount, attachedCount, dirtyDeleteCount }
}
