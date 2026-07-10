import { describe, expect, it } from 'vitest'
import { directTaskCleanup } from '../../src/shared/taskCleanup'
import type { CleanupPlanEntry } from '../../src/shared/types'

function entry(
  worktreeId: string,
  origin: CleanupPlanEntry['origin'],
  dirty = false
): CleanupPlanEntry {
  return {
    worktreeId,
    repoId: `repo-${worktreeId}`,
    repoName: worktreeId,
    path: `/worktrees/${worktreeId}`,
    branch: `task/${worktreeId}`,
    origin,
    dirty,
    setupState: 'ready',
    defaultAction: origin === 'attached' ? 'detach' : dirty ? 'skip' : 'delete',
    requiresConfirmation: origin === 'created' && dirty
  }
}

describe('directTaskCleanup', () => {
  it('deletes created worktrees and detaches externally managed worktrees', () => {
    const result = directTaskCleanup([
      entry('clean-created', 'created'),
      entry('dirty-created', 'created', true),
      entry('dirty-attached', 'attached', true)
    ])

    expect(result.decisions).toEqual({
      'clean-created': 'delete',
      'dirty-created': 'delete',
      'dirty-attached': 'detach'
    })
    expect(result.createdCount).toBe(2)
    expect(result.attachedCount).toBe(1)
    expect(result.dirtyDeleteCount).toBe(1)
  })

  it('returns an empty, non-destructive plan when the task has no worktrees', () => {
    expect(directTaskCleanup([])).toEqual({
      decisions: {},
      createdCount: 0,
      attachedCount: 0,
      dirtyDeleteCount: 0
    })
  })
})
