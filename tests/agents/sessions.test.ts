import { beforeEach, describe, expect, it } from 'vitest'
import {
  markAgentActivity,
  markAgentExited,
  markAgentProviderSession,
  registerAgentSession
} from '../../src/main/agents/sessions'
import { getState, replaceState } from '../../src/main/store'
import { INITIAL_APP_STATE } from '../../src/shared/types'

function spawn(id: string): void {
  registerAgentSession({
    id,
    workspaceId: 'ws',
    scope: { kind: 'task', taskId: 'task' },
    repoId: 'repo',
    worktreeId: 'wt',
    agent: 'claude'
  })
}

describe('agent session registry', () => {
  beforeEach(() => {
    replaceState(structuredClone(INITIAL_APP_STATE))
  })

  it('registers a running session and marks it exited', () => {
    spawn('pty-1')
    expect(getState().agentSessions).toHaveLength(1)
    expect(getState().agentSessions[0]).toMatchObject({
      id: 'pty-1',
      activity: 'needs-input',
      status: 'running'
    })
    expect(getState().agentSessions[0].startedAt).toBeTruthy()

    markAgentExited('pty-1', 2)
    expect(getState().agentSessions[0]).toMatchObject({
      status: 'exited',
      activity: 'finished',
      exitCode: 2
    })
    expect(getState().agentSessions[0].endedAt).toBeTruthy()
  })

  it('tracks turn activity and rejects stale or post-exit lifecycle events', () => {
    spawn('pty-activity')
    const startedAt = getState().agentSessions[0].activityUpdatedAt!

    markAgentActivity('pty-activity', 'working', '9999-07-11T12:00:00.000Z')
    markAgentActivity('pty-activity', 'needs-input', startedAt)
    expect(getState().agentSessions[0]).toMatchObject({
      activity: 'working',
      activityUpdatedAt: '9999-07-11T12:00:00.000Z'
    })

    markAgentExited('pty-activity', 0)
    markAgentActivity('pty-activity', 'needs-input', '9999-07-11T13:00:00.000Z')
    expect(getState().agentSessions[0]).toMatchObject({
      activity: 'finished',
      status: 'exited'
    })
  })

  it('tracks the latest provider conversation only while the PTY is running', () => {
    spawn('pty-provider')
    markAgentProviderSession('pty-provider', '11111111-1111-4111-8111-111111111111')
    markAgentProviderSession('pty-provider', '22222222-2222-4222-8222-222222222222')
    expect(getState().agentSessions[0].providerSessionId).toBe(
      '22222222-2222-4222-8222-222222222222'
    )

    markAgentExited('pty-provider', 0)
    markAgentProviderSession('pty-provider', '33333333-3333-4333-8333-333333333333')
    expect(getState().agentSessions[0].providerSessionId).toBe(
      '22222222-2222-4222-8222-222222222222'
    )
  })

  it('ignores exits for unknown ptys (non-agent terminals)', () => {
    markAgentExited('not-an-agent', 0)
    expect(getState().agentSessions).toHaveLength(0)
  })

  it('caps exited history but never evicts running sessions', () => {
    spawn('running-one')
    for (let i = 0; i < 35; i++) {
      spawn(`done-${i}`)
      markAgentExited(`done-${i}`, 0)
    }
    const sessions = getState().agentSessions
    expect(sessions.filter((s) => s.status === 'exited')).toHaveLength(30)
    expect(sessions.find((s) => s.id === 'running-one')?.status).toBe('running')
    // the oldest exited sessions were dropped
    expect(sessions.some((s) => s.id === 'done-0')).toBe(false)
    expect(sessions.some((s) => s.id === 'done-34')).toBe(true)
  })
})
