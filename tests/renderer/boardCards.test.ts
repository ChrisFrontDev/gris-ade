import { describe, expect, it } from 'vitest'
import type { AgentSessionRecord, RepoGitStatus, TaskRecord } from '@shared/types'
import { cardAgentBadges, cardRepoMeta, cardVerification } from '../../src/renderer/src/lib/boardCards'

function worktree(id: string, repoId: string, setupState: 'ready' | 'failed' | 'pending' = 'ready') {
  return {
    id,
    repoId,
    path: `/ws/worktrees/t/${repoId}`,
    branch: 'task/t',
    origin: 'created' as const,
    setupState
  }
}

function task(patch: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id: 'task',
    slug: 't',
    title: 'Task',
    repoScopes: {},
    worktrees: [worktree('wt-a', 'repo-a'), worktree('wt-b', 'repo-b')],
    effectiveRootPath: '/ws/worktrees/t',
    createdAt: '2026-01-01T00:00:00.000Z',
    status: 'active',
    ...patch
  }
}

function status(sha: string, patch: Partial<RepoGitStatus> = {}): RepoGitStatus {
  return {
    repoId: 'x',
    branch: 'task/t',
    detached: false,
    headSha: sha,
    dirty: false,
    staged: [],
    unstaged: [],
    untracked: [],
    upstream: null,
    hasUpstream: false,
    ahead: 0,
    behind: 0,
    conflicted: [],
    ...patch
  }
}

function session(patch: Partial<AgentSessionRecord>): AgentSessionRecord {
  return {
    id: Math.random().toString(36).slice(2),
    workspaceId: 'ws',
    agent: 'claude',
    status: 'running',
    startedAt: '2026-01-01T00:00:00.000Z',
    ...patch
  }
}

describe('cardVerification', () => {
  const verifiedTask = task({
    delivery: {
      verification: {
        id: 'v1',
        startedAt: '',
        completedAt: '',
        heads: { 'repo-a': 'aaa', 'repo-b': 'bbb' },
        checks: [
          { repoId: 'repo-a', kind: 'test', status: 'passed', exitCode: 0, durationMs: 1 },
          { repoId: 'repo-b', kind: 'build', status: 'passed', exitCode: 0, durationMs: 1 }
        ]
      }
    }
  })

  it('is undefined when never verified', () => {
    expect(cardVerification(task(), {})).toBeUndefined()
  })

  it('is verified when heads still match and all checks passed', () => {
    const live = { 'wt-a': status('aaa'), 'wt-b': status('bbb') }
    expect(cardVerification(verifiedTask, live)).toBe('verified')
  })

  it('is failed when heads match but a check failed', () => {
    const failed = task({
      delivery: {
        verification: {
          ...verifiedTask.delivery!.verification!,
          checks: [{ repoId: 'repo-a', kind: 'test', status: 'failed', exitCode: 1, durationMs: 1 }]
        }
      }
    })
    const live = { 'wt-a': status('aaa'), 'wt-b': status('bbb') }
    expect(cardVerification(failed, live)).toBe('failed')
  })

  it('is stale the moment any worktree head moves', () => {
    const live = { 'wt-a': status('aaa'), 'wt-b': status('ccc') }
    expect(cardVerification(verifiedTask, live)).toBe('stale')
  })

  it('is stale while live status is missing (never presents fiction as fresh)', () => {
    expect(cardVerification(verifiedTask, { 'wt-a': status('aaa') })).toBe('stale')
  })
})

describe('cardAgentBadges', () => {
  it('counts running agents and the needs-input subset, task-scoped via AgentScope', () => {
    const sessions = [
      session({ scope: { kind: 'task', taskId: 'task' }, activity: 'working' }),
      session({ scope: { kind: 'task', taskId: 'task' }, activity: 'needs-input' }),
      session({ scope: { kind: 'task', taskId: 'task' }, status: 'exited', exitCode: 0 }),
      session({ scope: { kind: 'task', taskId: 'other-task' }, activity: 'needs-input' }),
      session({ scope: { kind: 'primary' }, activity: 'needs-input' })
    ]
    expect(cardAgentBadges(sessions, 'task')).toEqual({ running: 2, needsInput: 1 })
  })

  it('never counts legacy taskId cross-contamination from other tasks', () => {
    const sessions = [session({ scope: { kind: 'task', taskId: 'other' } })]
    expect(cardAgentBadges(sessions, 'task')).toEqual({ running: 0, needsInput: 0 })
  })
})

describe('cardRepoMeta', () => {
  it('counts dirty ready worktrees and sums unpushed commits', () => {
    const live = {
      'wt-a': status('aaa', { dirty: true, unstaged: ['x'], ahead: 2 }),
      'wt-b': status('bbb', { ahead: 1 })
    }
    expect(cardRepoMeta(task(), live)).toEqual({ dirty: 1, ahead: 3 })
  })

  it('ignores non-ready worktrees entirely', () => {
    const t = task({ worktrees: [worktree('wt-a', 'repo-a', 'failed')] })
    const live = { 'wt-a': status('aaa', { dirty: true, ahead: 5 }) }
    expect(cardRepoMeta(t, live)).toEqual({ dirty: 0, ahead: 0 })
  })

  it('is zero-clean when nothing is dirty or ahead', () => {
    const live = { 'wt-a': status('aaa'), 'wt-b': status('bbb') }
    expect(cardRepoMeta(task(), live)).toEqual({ dirty: 0, ahead: 0 })
  })
})
