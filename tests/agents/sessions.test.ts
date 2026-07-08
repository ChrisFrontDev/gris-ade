import { beforeEach, describe, expect, it } from 'vitest'
import { markAgentExited, registerAgentSession } from '../../src/main/agents/sessions'
import { getState, replaceState } from '../../src/main/store'
import { INITIAL_APP_STATE } from '../../src/shared/types'

function spawn(id: string): void {
  registerAgentSession({
    id,
    workspaceId: 'ws',
    taskId: 'task',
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
    expect(getState().agentSessions[0]).toMatchObject({ id: 'pty-1', status: 'running' })
    expect(getState().agentSessions[0].startedAt).toBeTruthy()

    markAgentExited('pty-1', 2)
    expect(getState().agentSessions[0]).toMatchObject({
      status: 'exited',
      exitCode: 2
    })
    expect(getState().agentSessions[0].endedAt).toBeTruthy()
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
