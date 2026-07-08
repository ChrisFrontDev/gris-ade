import { useSyncExternalStore } from 'react'

/** Renderer-side registry of open terminal sessions, shared between the
 *  task panel (agent launches) and the terminal panel (tabs). */

export interface TerminalSession {
  id: string
  label: string
  cwd: string
}

let sessions: TerminalSession[] = []
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

export function addTerminalSession(session: TerminalSession): void {
  sessions = [...sessions, session]
  emit()
}

export function removeTerminalSession(id: string): void {
  void window.gris.invoke('pty:dispose', { id })
  sessions = sessions.filter((s) => s.id !== id)
  emit()
}

export function dropTerminalSession(id: string): void {
  sessions = sessions.filter((s) => s.id !== id)
  emit()
}

export function useTerminalSessions(): TerminalSession[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => sessions
  )
}
