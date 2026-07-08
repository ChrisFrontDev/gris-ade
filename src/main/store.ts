import { BrowserWindow } from 'electron'
import { PUSH } from '@shared/ipc'
import type { AppState } from '@shared/types'
import { INITIAL_APP_STATE } from '@shared/types'

/**
 * Single source of truth for application state.
 * Mutations go through update(); every update broadcasts the full state
 * to all renderer windows and notifies persistence subscribers.
 */

type PersistListener = (state: AppState) => void

let state: AppState = structuredClone(INITIAL_APP_STATE)
const persistListeners: PersistListener[] = []

export function getState(): AppState {
  return state
}

export function replaceState(next: AppState): void {
  state = next
  broadcast()
}

export function update(mutate: (draft: AppState) => void): void {
  mutate(state)
  broadcast()
  for (const listener of persistListeners) listener(state)
}

export function onPersist(listener: PersistListener): void {
  persistListeners.push(listener)
}

function broadcast(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(PUSH.state, state)
  }
}
