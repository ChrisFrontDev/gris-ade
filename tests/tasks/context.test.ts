import { beforeEach, describe, expect, it } from 'vitest'
import {
  setActiveContext,
  setStartupContext,
  togglePrimaryLastContext
} from '../../src/main/tasks/context'
import { getState, replaceState } from '../../src/main/store'
import { INITIAL_APP_STATE, type WorkspaceRoot } from '../../src/shared/types'

function makeWorkspace(): WorkspaceRoot {
  return {
    id: 'ws',
    path: '/ws',
    name: 'ws',
    worktreesRootPath: '/ws/worktrees',
    repos: [],
    tasks: [
      {
        id: 'task',
        slug: 'task',
        title: 'Task',
        repoScopes: {},
        worktrees: [],
        effectiveRootPath: '/ws',
        createdAt: '2026-01-01T00:00:00.000Z',
        status: 'active'
      }
    ],
    detectedUnregistered: [],
    duplicateGroups: []
  }
}

describe('workspace context actions', () => {
  beforeEach(() => {
    replaceState({
      ...structuredClone(INITIAL_APP_STATE),
      workspaces: [makeWorkspace()],
      activeWorkspaceId: 'ws'
    })
  })

  it('remembers a task while selecting Primary and toggles back to it', () => {
    setActiveContext('ws', 'task')
    expect(getState().activeTaskId).toBe('task')
    expect(getState().workspaces[0].lastTaskId).toBe('task')

    setActiveContext('ws')
    expect(getState().activeTaskId).toBeUndefined()
    expect(getState().workspaces[0].lastTaskId).toBe('task')

    togglePrimaryLastContext('ws')
    expect(getState().activeTaskId).toBe('task')
    togglePrimaryLastContext('ws')
    expect(getState().activeTaskId).toBeUndefined()
  })

  it('captures a legacy active task when toggling to Primary', () => {
    replaceState({ ...getState(), activeTaskId: 'task' })
    togglePrimaryLastContext('ws')
    expect(getState().activeTaskId).toBeUndefined()
    expect(getState().workspaces[0].lastTaskId).toBe('task')
    togglePrimaryLastContext('ws')
    expect(getState().activeTaskId).toBe('task')
  })

  it('persists the startup preference without changing the current context', () => {
    setActiveContext('ws', 'task')
    setStartupContext('ws', 'primary')
    expect(getState().activeTaskId).toBe('task')
    expect(getState().workspaces[0].startupContext).toBe('primary')
  })
})
