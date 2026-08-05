import type { WorkspaceRoot } from '@shared/types'
import { primaryLastToggleTarget } from '@shared/context'
import { update } from '../store'

function workspaceIn(
  draft: { workspaces: WorkspaceRoot[] },
  workspaceId: string
): WorkspaceRoot | undefined {
  return draft.workspaces.find((workspace) => workspace.id === workspaceId)
}

/** Select Primary or one active task and remember task selections for toggling. */
export function setActiveContext(workspaceId: string, taskId?: string): void {
  update((draft) => {
    const workspace = workspaceIn(draft, workspaceId)
    if (!workspace) return
    const task = taskId
      ? workspace.tasks.find((candidate) => candidate.id === taskId && candidate.status === 'active')
      : undefined
    draft.activeWorkspaceId = workspaceId
    draft.activeTaskId = task?.id
    if (task) workspace.lastTaskId = task.id
  })
}

/** Toggle the active workspace between Primary and its last still-active task. */
export function togglePrimaryLastContext(workspaceId: string): void {
  update((draft) => {
    const workspace = workspaceIn(draft, workspaceId)
    if (!workspace) return
    const target = primaryLastToggleTarget(workspace, draft.activeTaskId)
    if (!target.changed) return
    if (!target.taskId && draft.activeTaskId) workspace.lastTaskId = draft.activeTaskId
    draft.activeWorkspaceId = workspaceId
    draft.activeTaskId = target.taskId
    if (target.taskId) workspace.lastTaskId = target.taskId
  })
}

export function setStartupContext(
  workspaceId: string,
  startupContext: WorkspaceRoot['startupContext']
): void {
  if (startupContext !== 'last' && startupContext !== 'primary') {
    throw new Error(`Invalid startup context: ${startupContext}`)
  }
  update((draft) => {
    const workspace = workspaceIn(draft, workspaceId)
    if (workspace) workspace.startupContext = startupContext
  })
}
