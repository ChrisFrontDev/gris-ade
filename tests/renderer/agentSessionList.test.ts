import { describe, expect, it } from 'vitest'
import type {
  AgentSessionHistoryEntry,
  AgentSessionRecord,
  WorkspaceRoot
} from '../../src/shared/types'
import {
  agentAttentionGroup,
  agentNeedsInputCount,
  agentSessionActivity,
  agentSessionActivityLabel,
  agentSessionCardTitle,
  agentSessionContextLabel,
  agentSessionTitle,
  latestAgentTurns,
  relativeSessionTime,
  scopedAgentSessions
} from '../../src/renderer/src/lib/agentSessionList'

function session(
  id: string,
  overrides: Partial<AgentSessionRecord> = {}
): AgentSessionRecord {
  return {
    id,
    workspaceId: 'ws',
    scope: { kind: 'task', taskId: 'task-a' },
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
      historical('b', { scope: { kind: 'task', taskId: 'task-b' } }),
      historical('primary', { scope: { kind: 'primary' } }),
      historical('legacy', { scope: undefined, taskId: 'task-a' }),
      historical('c', { workspaceId: 'other' })
    ]
    expect(scopedAgentSessions([], history, 'ws', 'task-a').map((item) => item.session.id)).toEqual([
      'a',
      'legacy'
    ])
    expect(scopedAgentSessions([], history, 'ws').map((item) => item.session.id)).toEqual([
      'a',
      'b',
      'primary',
      'legacy'
    ])
  })

  it('uses live status, durable transcript metadata, and puts running sessions first', () => {
    const live = [
      session('same', { status: 'running', activity: 'working', title: 'codex · api' })
    ]
    const history = [
      historical('newer-exit', { startedAt: '2026-02-01T00:00:00.000Z' }),
      historical('same', {
        status: 'exited',
        title: undefined,
        outputLines: 42,
        preview: 'Agent: Finished the requested changes.',
        structuredTitle: 'Fix flaky tests',
        messageCount: 8,
        hasStructuredTranscript: true,
        providerSessionId: 'provider-session'
      })
    ]
    const result = scopedAgentSessions(live, history, 'ws')
    expect(result.map((item) => item.session.id)).toEqual(['same', 'newer-exit'])
    expect(result[0]).toMatchObject({
      session: { status: 'running', title: 'codex · api' },
      hasTranscript: true,
      outputLines: 42,
      preview: 'Agent: Finished the requested changes.',
      structuredTitle: 'Fix flaky tests',
      messageCount: 8,
      hasStructuredTranscript: true,
      providerSessionId: 'provider-session'
    })
  })

  it('orders sessions by attention before recency and supports legacy activity', () => {
    const live = [
      session('finished', {
        status: 'running',
        activity: 'finished',
        startedAt: '2026-04-01T00:00:00.000Z'
      }),
      session('working', {
        status: 'running',
        activity: 'working',
        startedAt: '2026-03-01T00:00:00.000Z'
      }),
      session('needs-input', {
        status: 'running',
        activity: 'needs-input',
        startedAt: '2026-02-01T00:00:00.000Z'
      })
    ]

    const result = scopedAgentSessions(live, [], 'ws')
    expect(result.map((item) => item.session.id)).toEqual([
      'needs-input',
      'working',
      'finished'
    ])
    expect(agentAttentionGroup(result[0].session)).toBe('needs-input')
    expect(agentSessionActivity(session('legacy-running', { status: 'running' }))).toBe('working')
    expect(agentSessionActivity(session('legacy-exit', { status: 'exited' }))).toBe('finished')
    expect(agentNeedsInputCount(live, 'ws', 'task-a')).toBe(1)
    expect(agentNeedsInputCount(live, 'ws', 'task-b')).toBe(0)
    expect(agentNeedsInputCount(live, undefined)).toBe(0)
  })
})

describe('latestAgentTurns', () => {
  it('keeps only the last three provider-native conversation messages', () => {
    const messages = ['one', 'two', 'three', 'four'].map((text, index) => ({
      id: String(index),
      role: index % 2 === 0 ? ('user' as const) : ('assistant' as const),
      text
    }))
    expect(latestAgentTurns(messages).map((message) => message.text)).toEqual([
      'two',
      'three',
      'four'
    ])
    expect(latestAgentTurns(messages, 0)).toEqual([])
  })
})

describe('agentSessionTitle', () => {
  const workspace: WorkspaceRoot = {
    id: 'ws',
    path: '/ws',
    name: 'workspace',
    worktreesRootPath: '/ws/worktrees',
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
    const primary = session('primary', {
      scope: { kind: 'primary' },
      taskId: undefined,
      repoId: 'repo-api'
    })
    expect(agentSessionTitle(primary, workspace)).toBe('codex · Primary · api')
    expect(agentSessionContextLabel(primary, workspace)).toBe('Primary')
    expect(agentSessionContextLabel(session('task'), workspace)).toBe('Task · improve-sessions')
  })

  it('uses the task title for mechanical launch labels and formats relative age', () => {
    expect(agentSessionCardTitle(session('a', { title: 'codex · api' }), workspace)).toBe(
      'Improve sessions'
    )
    expect(agentSessionCardTitle(session('b', { title: 'Investigate flaky tests' }), workspace)).toBe(
      'Investigate flaky tests'
    )
    expect(agentSessionCardTitle(session('c'), workspace, 'Identify current model')).toBe(
      'Identify current model'
    )
    expect(agentSessionActivityLabel(2, 90, 8192)).toBe('2 msgs')
    expect(agentSessionActivityLabel(undefined, 90, 8192)).toBe('90 lines')
    expect(agentSessionActivityLabel(undefined, undefined, 8192)).toBe('8 KB')
    const now = new Date('2026-07-10T12:00:00.000Z').getTime()
    expect(relativeSessionTime('2026-07-10T11:59:30.000Z', now)).toBe('now')
    expect(relativeSessionTime('2026-07-10T11:52:00.000Z', now)).toBe('8m ago')
    expect(relativeSessionTime('2026-07-10T10:00:00.000Z', now)).toBe('2h ago')
    expect(relativeSessionTime('2026-07-03T12:00:00.000Z', now)).toBe('7d ago')
  })
})
