import { describe, expect, it } from 'vitest'
import { deriveColumn, displayColumn } from '../../src/shared/board'
import type {
  AgentSessionRecord,
  RepoGitStatus,
  TaskRecord
} from '../../src/shared/types'

function makeTask(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id: 't1',
    slug: 'add-sso',
    title: 'Add SSO',
    repoScopes: {},
    worktrees: [
      {
        id: 'wt1',
        repoId: 'r1',
        path: '/x/wt1',
        branch: 'task/add-sso',
        origin: 'created',
        setupState: 'ready'
      }
    ],
    effectiveRootPath: '/x',
    createdAt: '2026-01-01T00:00:00.000Z',
    status: 'active',
    ...overrides
  }
}

function gitStatus(overrides: Partial<RepoGitStatus> = {}): RepoGitStatus {
  return {
    repoId: 'r1',
    branch: 'task/add-sso',
    detached: false,
    headSha: 'abc',
    dirty: false,
    staged: [],
    unstaged: [],
    untracked: [],
    upstream: null,
    hasUpstream: false,
    ahead: 0,
    behind: 0,
    conflicted: [],
    ...overrides
  }
}

function session(status: 'running' | 'exited', taskId = 't1'): AgentSessionRecord {
  return {
    id: `s-${status}-${taskId}`,
    workspaceId: 'ws',
    scope: { kind: 'task', taskId },
    agent: 'claude',
    status,
    startedAt: '2026-01-01T00:00:00.000Z'
  }
}

const empty = { worktreeGitStatus: {}, agentSessions: [] }

describe('deriveColumn', () => {
  it('non-active tasks are done regardless of anything else', () => {
    expect(deriveColumn(makeTask({ status: 'cleaned' }), empty)).toBe('done')
    expect(
      deriveColumn(makeTask({ status: 'archived' }), {
        worktreeGitStatus: { wt1: gitStatus({ dirty: true }) },
        agentSessions: [session('running')]
      })
    ).toBe('done')
  })

  it('a running agent puts the task in progress — even when dirty', () => {
    expect(
      deriveColumn(makeTask(), {
        worktreeGitStatus: { wt1: gitStatus({ dirty: true }) },
        agentSessions: [session('running')]
      })
    ).toBe('in-progress')
  })

  it('confirmed delivery moves a quiet active task to done', () => {
    expect(
      deriveColumn(
        makeTask({
          delivery: {
            confirmedAt: '2026-01-02T00:00:00.000Z',
            confirmedHeads: { r1: 'abc' }
          }
        }),
        { worktreeGitStatus: { wt1: gitStatus() }, agentSessions: [] }
      )
    ).toBe('done')
    expect(
      deriveColumn(
        makeTask({ delivery: { confirmedAt: '2026-01-02T00:00:00.000Z' } }),
        { worktreeGitStatus: {}, agentSessions: [session('running')] }
      )
    ).toBe('in-progress')
  })

  it('invalidates the done column when a confirmed task head changes', () => {
    expect(
      deriveColumn(
        makeTask({
          delivery: {
            confirmedAt: '2026-01-02T00:00:00.000Z',
            confirmedHeads: { r1: 'abc' }
          }
        }),
        { worktreeGitStatus: { wt1: gitStatus({ headSha: 'def', ahead: 1 }) }, agentSessions: [] }
      )
    ).toBe('in-review')
  })

  it('dirty or ahead worktrees put the task in review', () => {
    expect(
      deriveColumn(makeTask(), {
        worktreeGitStatus: { wt1: gitStatus({ dirty: true }) },
        agentSessions: []
      })
    ).toBe('in-review')
    expect(
      deriveColumn(makeTask(), {
        worktreeGitStatus: { wt1: gitStatus({ ahead: 2 }) },
        agentSessions: []
      })
    ).toBe('in-review')
  })

  it('an exited agent alone also means in review', () => {
    expect(
      deriveColumn(makeTask(), { worktreeGitStatus: {}, agentSessions: [session('exited')] })
    ).toBe('in-review')
  })

  it('sessions of other tasks are ignored', () => {
    expect(
      deriveColumn(makeTask(), {
        worktreeGitStatus: {},
        agentSessions: [session('running', 'other-task')]
      })
    ).toBe('backlog')
  })

  it('clean, quiet, active → backlog (including missing git status right after launch)', () => {
    expect(deriveColumn(makeTask(), empty)).toBe('backlog')
    expect(
      deriveColumn(makeTask(), {
        worktreeGitStatus: { wt1: gitStatus() },
        agentSessions: []
      })
    ).toBe('backlog')
  })
})

describe('displayColumn', () => {
  const pinned = makeTask({
    board: { column: 'backlog', derivedAtSet: 'in-review', setAt: '2026-01-02T00:00:00.000Z' }
  })

  it('honors the pin while the derived column is unchanged', () => {
    expect(displayColumn(pinned, 'in-review')).toBe('backlog')
  })

  it('auto-releases the pin the moment the derived column moves', () => {
    expect(displayColumn(pinned, 'in-progress')).toBe('in-progress')
    expect(displayColumn(pinned, 'done')).toBe('done')
  })

  it('no pin → derived', () => {
    expect(displayColumn(makeTask(), 'in-review')).toBe('in-review')
  })
})
