import type { WorkspaceRoot } from './types'

function isActiveTask(workspace: WorkspaceRoot, taskId: string | undefined): boolean {
  return !!taskId && workspace.tasks.some((task) => task.id === taskId && task.status === 'active')
}

/** Resolve persisted context at process startup. Legacy workspaces default to
 *  the previous behavior: restore the last context. */
export function startupTaskId(
  workspace: WorkspaceRoot | undefined,
  persistedTaskId: string | undefined
): string | undefined {
  if (!workspace || workspace.startupContext === 'primary') return undefined
  return isActiveTask(workspace, persistedTaskId) ? persistedTaskId : undefined
}

export interface ContextToggleTarget {
  changed: boolean
  taskId?: string
}

/** An active task always toggles to Primary. From Primary, return to the
 *  remembered task only while it remains active. */
export function primaryLastToggleTarget(
  workspace: WorkspaceRoot,
  activeTaskId: string | undefined
): ContextToggleTarget {
  if (isActiveTask(workspace, activeTaskId)) return { changed: true }
  if (isActiveTask(workspace, workspace.lastTaskId)) {
    return { changed: true, taskId: workspace.lastTaskId }
  }
  return { changed: false }
}
