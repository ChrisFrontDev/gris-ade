import type { AgentScope } from '@shared/types'

export interface AgentExecutionScope {
  workspaceId: string
  scope: AgentScope
}

/** Task keys retain the pre-Primary layout so existing audit logs remain
 * visible. Primary is isolated by workspace because it has no task id. */
export function agentScopeStorageKey(context: AgentExecutionScope): string {
  return context.scope.kind === 'task'
    ? context.scope.taskId
    : `primary-${context.workspaceId}`
}
