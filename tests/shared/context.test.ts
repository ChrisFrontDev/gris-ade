import { describe, expect, it } from 'vitest'
import { primaryLastToggleTarget, startupTaskId } from '../../src/shared/context'
import type { WorkspaceRoot } from '../../src/shared/types'

function workspace(overrides: Partial<WorkspaceRoot> = {}): WorkspaceRoot {
  return {
    id: 'ws',
    path: '/ws',
    name: 'ws',
    worktreesRootPath: '/ws/worktrees',
    repos: [],
    tasks: [
      {
        id: 'task-active',
        slug: 'active',
        title: 'Active',
        repoScopes: {},
        worktrees: [],
        effectiveRootPath: '/ws',
        createdAt: '2026-01-01T00:00:00.000Z',
        status: 'active'
      },
      {
        id: 'task-cleaned',
        slug: 'cleaned',
        title: 'Cleaned',
        repoScopes: {},
        worktrees: [],
        effectiveRootPath: '/ws',
        createdAt: '2026-01-01T00:00:00.000Z',
        status: 'cleaned'
      }
    ],
    detectedUnregistered: [],
    duplicateGroups: [],
    ...overrides
  }
}

describe('startup context policy', () => {
  it('restores the active persisted task for legacy and last-context workspaces', () => {
    expect(startupTaskId(workspace(), 'task-active')).toBe('task-active')
    expect(startupTaskId(workspace({ startupContext: 'last' }), 'task-active')).toBe(
      'task-active'
    )
  })

  it('starts in Primary when configured and rejects stale task ids', () => {
    expect(startupTaskId(workspace({ startupContext: 'primary' }), 'task-active')).toBeUndefined()
    expect(startupTaskId(workspace(), 'task-cleaned')).toBeUndefined()
    expect(startupTaskId(workspace(), 'missing')).toBeUndefined()
  })
})

describe('Primary / last-task toggle policy', () => {
  it('moves an active task to Primary and Primary back to the remembered task', () => {
    const ws = workspace({ lastTaskId: 'task-active' })
    expect(primaryLastToggleTarget(ws, 'task-active')).toEqual({ changed: true })
    expect(primaryLastToggleTarget(ws, undefined)).toEqual({
      changed: true,
      taskId: 'task-active'
    })
  })

  it('does nothing when the remembered task is no longer active', () => {
    expect(primaryLastToggleTarget(workspace({ lastTaskId: 'task-cleaned' }), undefined)).toEqual({
      changed: false
    })
  })
})
