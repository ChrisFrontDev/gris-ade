import { describe, expect, it } from 'vitest'
import {
  collectAttention,
  fleetAttentionCount,
  rankAttention,
  resolveAttentionDestination
} from '../../src/renderer/src/lib/missionControl'
import { INITIAL_APP_STATE, type AppState, type RepoGitStatus } from '../../src/shared/types'

describe('Mission Control Primary destinations', () => {
  it('surfaces Primary Git state and resolves Primary versus task jumps', () => {
    const state = missionState()
    const attention = collectAttention(state)
    const primary = attention.find((item) => item.key === 'dirty:repo-primary')!
    const task = attention.find((item) => item.key === 'dirty:wt-task')!

    expect(primary.title).toContain('Primary')
    expect(resolveAttentionDestination(primary, state)).toEqual({
      workspaceId: 'workspace',
      gitTarget: { repoId: 'repo-primary' }
    })
    expect(resolveAttentionDestination(task, state)).toEqual({
      workspaceId: 'workspace',
      taskId: 'task',
      gitTarget: { repoId: 'repo-primary', worktreeId: 'wt-task' }
    })
  })

  it('routes failed agent terminals back to their original scope', () => {
    const state = missionState()
    const primary = collectAttention(state).find((item) => item.key === 'agent:agent-primary')!
    const task = collectAttention(state).find((item) => item.key === 'agent:agent-task')!

    expect(resolveAttentionDestination(primary, state)).toMatchObject({
      workspaceId: 'workspace',
      taskId: undefined,
      tabId: 'term:agent-primary'
    })
    expect(resolveAttentionDestination(task, state)).toMatchObject({
      workspaceId: 'workspace',
      taskId: 'task',
      tabId: 'term:agent-task'
    })
  })
})

describe('Mission Control status-error attention', () => {
  it('collects a failed status refresh with its message and routes it to source control', () => {
    const state = missionState()
    state.gitStatusErrors['repo-primary'] = 'fatal: not a git repository'

    const item = collectAttention(state).find((i) => i.key === 'status-error:repo-primary')!
    expect(item.kind).toBe('status-error')
    expect(item.title).toContain('Primary')
    expect(item.detail).toBe('fatal: not a git repository')
    expect(resolveAttentionDestination(item, state)).toEqual({
      workspaceId: 'workspace',
      gitTarget: { repoId: 'repo-primary' }
    })
  })

  it('ranks status errors ahead of unpushed and dirty items', () => {
    const state = missionState()
    state.gitStatusErrors['repo-primary'] = 'boom'
    const ranked = rankAttention(collectAttention(state))
    const errorIndex = ranked.findIndex((i) => i.kind === 'status-error')
    const dirtyIndex = ranked.findIndex((i) => i.kind === 'dirty')
    expect(errorIndex).toBeGreaterThanOrEqual(0)
    expect(dirtyIndex).toBeGreaterThan(errorIndex)
  })

  it('fleetAttentionCount counts ranked items plus pending approvals', () => {
    const state = missionState()
    const baseline = collectAttention(state).length
    expect(fleetAttentionCount(state)).toBe(baseline)

    state.pendingRemoteOps.push(
      { workspaceId: 'workspace', scope: { kind: 'primary' }, ts: '1', command: 'git push', cwd: '/workspace' },
      { workspaceId: 'workspace', scope: { kind: 'primary' }, ts: '2', command: 'git fetch', cwd: '/workspace' }
    )
    expect(fleetAttentionCount(state)).toBe(baseline + 2)
  })
})

function missionState(): AppState {
  const state = structuredClone(INITIAL_APP_STATE)
  state.workspaces.push({
    id: 'workspace',
    path: '/workspace',
    name: 'workspace',
    worktreesRootPath: '/workspace/worktrees',
    repos: [
      {
        id: 'repo-primary',
        name: 'api',
        path: '/workspace/api',
        relPath: 'api',
        role: 'backend',
        baseBranch: 'main',
        commandProfile: {
          cwdMode: 'repo-root',
          env: {},
          commands: {},
          initSubmodules: false,
          draft: false
        },
        registeredAt: '2026-08-05T00:00:00.000Z'
      }
    ],
    tasks: [
      {
        id: 'task',
        slug: 'task',
        title: 'Task',
        repoScopes: { 'repo-primary': 'in-scope' },
        worktrees: [
          {
            id: 'wt-task',
            repoId: 'repo-primary',
            path: '/workspace/worktrees/task/api',
            branch: 'task/task',
            origin: 'created',
            setupState: 'ready'
          }
        ],
        effectiveRootPath: '/workspace/worktrees/task/api',
        createdAt: '2026-08-05T00:00:00.000Z',
        status: 'active'
      }
    ],
    detectedUnregistered: [],
    duplicateGroups: []
  })
  state.gitStatus['repo-primary'] = gitStatus('repo-primary')
  state.worktreeGitStatus['wt-task'] = gitStatus('repo-primary')
  state.agentSessions.push(
    {
      id: 'agent-primary',
      workspaceId: 'workspace',
      scope: { kind: 'primary' },
      agent: 'codex',
      status: 'exited',
      exitCode: 1,
      startedAt: '2026-08-05T00:00:00.000Z'
    },
    {
      id: 'agent-task',
      workspaceId: 'workspace',
      scope: { kind: 'task', taskId: 'task' },
      agent: 'claude',
      status: 'exited',
      exitCode: 2,
      startedAt: '2026-08-05T00:00:00.000Z'
    }
  )
  return state
}

function gitStatus(repoId: string): RepoGitStatus {
  return {
    repoId,
    branch: 'feature',
    detached: false,
    headSha: 'abc',
    dirty: true,
    staged: [],
    unstaged: ['README.md'],
    untracked: [],
    upstream: null,
    hasUpstream: false,
    ahead: 0,
    behind: 0,
    conflicted: []
  }
}
