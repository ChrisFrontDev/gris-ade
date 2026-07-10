import { describe, expect, it } from 'vitest'
import type {
  AgentSessionHistoryEntry,
  AgentSessionRecord,
  WorkspaceRoot
} from '../../src/shared/types'
import {
  agentSessionTitle,
  scopedAgentSessions
} from '../../src/renderer/src/lib/agentSessionList'

function session(
  id: string,
  overrides: Partial<AgentSessionRecord> = {}
): AgentSessionRecord {
  return {
    id,
    workspaceId: 'ws',
    taskId: 'task-a',
    agent: 'codex',
    status: 'exited',
    startedAt: '2026-01-01T00:00:00.000Z',
    ...overrides
  }
}

function historical(
  id: string,
  overrides: Partial<AgentSessionHistoryEntry> = {}
): AgentSessionHistoryEntry {
  return { ...session(id), hasTranscript: true, ...overrides }
}

describe('scopedAgentSessions', () => {
  it('scopes to a task when selected and to the workspace in primary', () => {
    const history = [
      historical('a'),
      historical('b', { taskId: 'task-b' }),
      historical('c', { workspaceId: 'other' })
    ]
    expect(scopedAgentSessions([], history, 'ws', 'task-a').map((item) => item.session.id)).toEqual([
      'a'
    ])
    expect(scopedAgentSessions([], history, 'ws').map((item) => item.session.id)).toEqual(['a', 'b'])
  })

  it('uses live status, durable transcript metadata, and puts running sessions first', () => {
    const live = [session('same', { status: 'running', title: 'codex · api' })]
    const history = [
      historical('newer-exit', { startedAt: '2026-02-01T00:00:00.000Z' }),
      historical('same', { status: 'exited', title: undefined })
    ]
    const result = scopedAgentSessions(live, history, 'ws')
    expect(result.map((item) => item.session.id)).toEqual(['same', 'newer-exit'])
    expect(result[0]).toMatchObject({
      session: { status: 'running', title: 'codex · api' },
      hasTranscript: true
    })
  })
})

describe('agentSessionTitle', () => {
  const workspace: WorkspaceRoot = {
    id: 'ws',
    path: '/ws',
    name: 'workspace',
    worktreesDir: 'worktrees',
    repos: [
      {
        id: 'repo-api',
        name: 'api',
        path: '/ws/api',
        relPath: 'api',
        role: 'backend',
        baseBranch: 'main',
        commandProfile: {
          cwdMode: 'worktree',
          env: {},
          commands: {},
          initSubmodules: false,
          draft: false
        },
        registeredAt: '2026-01-01T00:00:00.000Z'
      }
    ],
    tasks: [
      {
        id: 'task-a',
        slug: 'improve-sessions',
        title: 'Improve sessions',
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

  it('shows an explicit title and reconstructs readable legacy titles', () => {
    expect(agentSessionTitle(session('a', { title: 'Fix auth flow' }), workspace)).toBe(
      'Fix auth flow'
    )
    expect(agentSessionTitle(session('b', { repoId: 'repo-api' }), workspace)).toBe('codex · api')
    expect(agentSessionTitle(session('c'), workspace)).toBe('codex · improve-sessions (root)')
  })
})
