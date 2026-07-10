import type { GridNode } from './gridModel'

export const MAIN_GROUP = 'main'

export interface ContextLayoutState {
  key: string
  workspaceId: string
  taskId?: string
  grid: GridNode
  groupOf: Record<string, string>
  activeByGroup: Record<string, string | undefined>
  focusedGroup: string
  maximizedGroup?: string
  activeTabId: string
}

export function editorContextKey(workspaceId: string, taskId?: string): string {
  return `${workspaceId}::${taskId ?? 'primary'}`
}

export function createContextLayout(workspaceId: string, taskId?: string): ContextLayoutState {
  return {
    key: editorContextKey(workspaceId, taskId),
    workspaceId,
    taskId,
    grid: { id: MAIN_GROUP, kind: 'leaf' },
    groupOf: {},
    activeByGroup: { [MAIN_GROUP]: 'overview' },
    focusedGroup: MAIN_GROUP,
    activeTabId: 'overview'
  }
}

/** Save the departing snapshot and restore (or initialize) the destination. */
export function switchContextLayout(
  layouts: Record<string, ContextLayoutState>,
  current: ContextLayoutState | undefined,
  workspaceId: string,
  taskId?: string
): { layouts: Record<string, ContextLayoutState>; active: ContextLayoutState } {
  const nextLayouts = current ? { ...layouts, [current.key]: current } : { ...layouts }
  const key = editorContextKey(workspaceId, taskId)
  const active = nextLayouts[key] ?? createContextLayout(workspaceId, taskId)
  return { layouts: { ...nextLayouts, [key]: active }, active }
}
