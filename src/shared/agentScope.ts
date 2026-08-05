import type { AgentScope, AgentSessionRecord } from './types'

/** New records carry scope; taskId remains a read-only compatibility path for
 * durable history written by versions that only supported task worktrees. */
export function agentSessionScope(session: Pick<AgentSessionRecord, 'scope' | 'taskId'>): AgentScope {
  if (session.scope) return session.scope
  return session.taskId ? { kind: 'task', taskId: session.taskId } : { kind: 'primary' }
}

export function agentScopeTaskId(scope: AgentScope): string | undefined {
  return scope.kind === 'task' ? scope.taskId : undefined
}

export function sameAgentScope(left: AgentScope, right: AgentScope): boolean {
  return (
    left.kind === right.kind &&
    (left.kind === 'primary' || (right.kind === 'task' && left.taskId === right.taskId))
  )
}
