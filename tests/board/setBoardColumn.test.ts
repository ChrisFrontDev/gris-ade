import { beforeEach, describe, expect, it } from 'vitest'
import type { WorkspaceRoot } from '../../src/shared/types'
import { INITIAL_APP_STATE } from '../../src/shared/types'
import { getState, replaceState, update } from '../../src/main/store'
import { setTaskBoardColumn } from '../../src/main/tasks/tasks'

function makeWorkspace(): WorkspaceRoot {
  return {
    id: 'ws1',
    path: '/ws',
    name: 'ws',
    worktreesRootPath: '/ws/worktrees',
    repos: [],
    tasks: [
      {
        id: 't1',
        slug: 'add-sso',
        title: 'Add SSO',
        repoScopes: {},
        worktrees: [
          {
            id: 'wt1',
            repoId: 'r1',
            path: '/ws/worktrees/add-sso/api',
            branch: 'task/add-sso',
            origin: 'created',
            setupState: 'ready'
          }
        ],
        effectiveRootPath: '/ws',
        createdAt: '2026-01-01T00:00:00.000Z',
        status: 'active'
      }
    ],
    detectedUnregistered: [],
    duplicateGroups: []
  }
}

function task() {
  return getState().workspaces[0].tasks[0]
}

describe('setTaskBoardColumn', () => {
  beforeEach(() => {
    replaceState({ ...structuredClone(INITIAL_APP_STATE), workspaces: [makeWorkspace()] })
  })

  it('pins a column and records the derived column at set time', () => {
    // clean/quiet task derives to backlog, so pinning in-review sticks
    setTaskBoardColumn('ws1', 't1', 'in-review')
    expect(task().board).toMatchObject({ column: 'in-review', derivedAtSet: 'backlog' })
    expect(task().board?.setAt).toBeTruthy()
  })

  it('dropping on the derived column clears the pin instead of storing a no-op', () => {
    setTaskBoardColumn('ws1', 't1', 'in-review')
    setTaskBoardColumn('ws1', 't1', 'backlog') // backlog IS the derived column
    expect(task().board).toBeUndefined()
  })

  it('null clears an existing pin', () => {
    setTaskBoardColumn('ws1', 't1', 'done')
    expect(task().board).toBeTruthy()
    setTaskBoardColumn('ws1', 't1', null)
    expect(task().board).toBeUndefined()
  })

  it('derivedAtSet reflects live transient state at the moment of the drag', () => {
    update((draft) => {
      draft.agentSessions.push({
        id: 's1',
        workspaceId: 'ws1',
        taskId: 't1',
        agent: 'claude',
        status: 'running',
        startedAt: '2026-01-01T00:00:00.000Z'
      })
    })
    setTaskBoardColumn('ws1', 't1', 'backlog')
    expect(task().board).toMatchObject({ column: 'backlog', derivedAtSet: 'in-progress' })
  })

  it('rejects non-active tasks and unknown ids', () => {
    update((draft) => {
      draft.workspaces[0].tasks[0].status = 'cleaned'
    })
    expect(() => setTaskBoardColumn('ws1', 't1', 'backlog')).toThrow(/active/i)
    expect(() => setTaskBoardColumn('nope', 't1', 'backlog')).toThrow()
    expect(() => setTaskBoardColumn('ws1', 'nope', 'backlog')).toThrow()
  })
})
