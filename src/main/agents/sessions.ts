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
  rec: Omit<AgentSessionRecord, 'activity' | 'activityUpdatedAt' | 'status' | 'startedAt'>
): AgentSessionRecord {
  const startedAt = new Date().toISOString()
  const full: AgentSessionRecord = {
    ...rec,
    activity: 'needs-input',
    activityUpdatedAt: startedAt,
    status: 'running',
    startedAt
  }
  update((draft) => {
    draft.agentSessions.push({ ...full })
  })
  return full
}

/** Apply a provider lifecycle event while rejecting stale or post-exit updates. */
export function markAgentActivity(
  ptyId: string,
  activity: NonNullable<AgentSessionRecord['activity']>,
  activityUpdatedAt = new Date().toISOString()
): void {
  update((draft) => {
    const session = draft.agentSessions.find((candidate) => candidate.id === ptyId)
    if (!session || session.status !== 'running') return
    if (session.activityUpdatedAt && activityUpdatedAt < session.activityUpdatedAt) return
    session.activity = activity
    session.activityUpdatedAt = activityUpdatedAt
  })
}

/** Bind the managed PTY to the provider's current native conversation. Hooks
 * may report a new id after an in-place /clear, so the latest valid id wins. */
export function markAgentProviderSession(ptyId: string, providerSessionId: string): void {
  update((draft) => {
    const session = draft.agentSessions.find((candidate) => candidate.id === ptyId)
    if (!session || session.status !== 'running') return
    session.providerSessionId = providerSessionId
  })
}

export function markAgentExited(ptyId: string, exitCode: number): void {
  update((draft) => {
    const session = draft.agentSessions.find((s) => s.id === ptyId && s.status === 'running')
    if (!session) return
    session.status = 'exited'
    session.exitCode = exitCode
    session.endedAt = new Date().toISOString()
    session.activity = 'finished'
    session.activityUpdatedAt = session.endedAt
    const exited = draft.agentSessions.filter((s) => s.status === 'exited')
    if (exited.length > MAX_EXITED) {
      const drop = new Set(exited.slice(0, exited.length - MAX_EXITED).map((s) => s.id))
      draft.agentSessions = draft.agentSessions.filter((s) => !drop.has(s.id))
    }
  })
}
