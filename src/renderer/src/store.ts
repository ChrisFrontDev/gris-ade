import { useEffect, useState } from 'react'
import type { AppState, TaskRecord, WorkspaceRoot } from '@shared/types'
import { PUSH } from '@shared/ipc'

/** Subscribe to the main process's full-state push. The renderer holds no
 *  authoritative state of its own — it is a projection of AppState. */
export function useAppState(): AppState | null {
  const [state, setState] = useState<AppState | null>(null)
  useEffect(() => {
    void window.gris.invoke('app:getState', undefined).then(setState)
    return window.gris.on(PUSH.state, setState)
  }, [])
  return state
}

export function activeWorkspace(state: AppState | null): WorkspaceRoot | null {
  if (!state?.activeWorkspaceId) return null
  return state.workspaces.find((w) => w.id === state.activeWorkspaceId) ?? null
}

/** The selected task context; null = the workspace's primary checkouts. */
export function activeTask(state: AppState | null): TaskRecord | null {
  const workspace = activeWorkspace(state)
  if (!workspace || !state?.activeTaskId) return null
  return (
    workspace.tasks.find((t) => t.id === state.activeTaskId && t.status === 'active') ?? null
  )
}
