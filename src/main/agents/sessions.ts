import type { AgentSessionRecord } from '@shared/types'
import { update } from '../store'

/**
 * Agent sessions in AppState: the record's id IS the pty id, so the
 * renderer can link a session to its terminal tab (`term:<id>`). Running
 * sessions are never evicted; exited ones are capped so Mission Control
 * shows recent history without unbounded growth.
 */

const MAX_EXITED = 30

export function registerAgentSession(
  rec: Omit<AgentSessionRecord, 'status' | 'startedAt'>
): AgentSessionRecord {
  const full: AgentSessionRecord = {
    ...rec,
    status: 'running',
    startedAt: new Date().toISOString()
  }
  update((draft) => {
    draft.agentSessions.push({ ...full })
  })
  return full
}

export function markAgentExited(ptyId: string, exitCode: number): void {
  update((draft) => {
    const session = draft.agentSessions.find((s) => s.id === ptyId && s.status === 'running')
    if (!session) return
    session.status = 'exited'
    session.exitCode = exitCode
    session.endedAt = new Date().toISOString()
    const exited = draft.agentSessions.filter((s) => s.status === 'exited')
    if (exited.length > MAX_EXITED) {
      const drop = new Set(exited.slice(0, exited.length - MAX_EXITED).map((s) => s.id))
      draft.agentSessions = draft.agentSessions.filter((s) => !drop.has(s.id))
    }
  })
}
