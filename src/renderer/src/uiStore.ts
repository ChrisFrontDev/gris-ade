import { useSyncExternalStore } from 'react'

/**
 * Center-area tab model, Orca-style: the overview, review surfaces and
 * terminals are all peer tabs. Terminal tabs own their PTY — closing one
 * disposes the session.
 */

export type Tab =
  | { id: 'overview'; kind: 'overview'; label: string }
  | { id: string; kind: 'review'; label: string; taskId: string }
  | { id: string; kind: 'terminal'; label: string; ptyId: string; cwd: string; repoName?: string }
  | { id: string; kind: 'editor'; label: string; path: string; repoName?: string; dirty?: boolean }
  | { id: string; kind: 'browser'; label: string; url: string }

interface UiState {
  tabs: Tab[]
  activeTabId: string
}

let state: UiState = {
  tabs: [{ id: 'overview', kind: 'overview', label: 'overview' }],
  activeTabId: 'overview'
}

const listeners = new Set<() => void>()

function set(next: UiState): void {
  state = next
  for (const listener of listeners) listener()
}

export function useUi(): UiState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => state
  )
}

export function activateTab(id: string): void {
  if (state.tabs.some((t) => t.id === id)) set({ ...state, activeTabId: id })
}

export function openReviewTab(taskId: string, label: string): void {
  const id = `review:${taskId}`
  if (!state.tabs.some((t) => t.id === id)) {
    set({
      ...state,
      tabs: [...state.tabs, { id, kind: 'review', label, taskId }],
      activeTabId: id
    })
  } else {
    activateTab(id)
  }
}

export function openTerminalTab(session: {
  id: string
  label: string
  cwd: string
  repoName?: string
}): void {
  const id = `term:${session.id}`
  set({
    ...state,
    tabs: [
      ...state.tabs,
      { id, kind: 'terminal', label: session.label, ptyId: session.id, cwd: session.cwd, repoName: session.repoName }
    ],
    activeTabId: id
  })
}

export function openFileTab(path: string, repoName?: string): void {
  const id = `file:${path}`
  if (!state.tabs.some((t) => t.id === id)) {
    const label = path.split('/').pop() ?? path
    set({
      ...state,
      tabs: [...state.tabs, { id, kind: 'editor', label, path, repoName }],
      activeTabId: id
    })
  } else {
    activateTab(id)
  }
}

export function setEditorDirty(path: string, dirty: boolean): void {
  set({
    ...state,
    tabs: state.tabs.map((t) => (t.kind === 'editor' && t.path === path ? { ...t, dirty } : t))
  })
}

let browserCounter = 0

export function openBrowserTab(url: string): void {
  const id = `browser:${++browserCounter}`
  let label: string
  try {
    label = new URL(url).host || url
  } catch {
    label = url
  }
  set({
    ...state,
    tabs: [...state.tabs, { id, kind: 'browser', label, url }],
    activeTabId: id
  })
}

export function setBrowserLabel(id: string, label: string): void {
  set({
    ...state,
    tabs: state.tabs.map((t) => (t.id === id && t.kind === 'browser' ? { ...t, label } : t))
  })
}

export function closeTab(id: string): void {
  const tab = state.tabs.find((t) => t.id === id)
  if (!tab || tab.kind === 'overview') return
  if (tab.kind === 'terminal') {
    void window.gris.invoke('pty:dispose', { id: tab.ptyId })
  }
  const tabs = state.tabs.filter((t) => t.id !== id)
  set({
    ...state,
    tabs,
    activeTabId: state.activeTabId === id ? tabs[tabs.length - 1].id : state.activeTabId
  })
}

/** a PTY died on its own (agent exited) — mark the tab, keep it inspectable */
export function markTerminalExited(ptyId: string): void {
  set({
    ...state,
    tabs: state.tabs.map((t) =>
      t.kind === 'terminal' && t.ptyId === ptyId && !t.label.endsWith(' · exited')
        ? { ...t, label: `${t.label} · exited` }
        : t
    )
  })
}
