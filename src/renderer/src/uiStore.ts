import { useSyncExternalStore } from 'react'

/**
 * Center-area tab model, Orca-style: the overview, review surfaces,
 * terminals, editors and browsers are all peer tabs. Every tab except the
 * overview belongs to ONE workspace — the strip only shows the active
 * workspace's tabs, while hidden workspaces keep their terminals alive.
 * Closing a terminal tab disposes its PTY.
 */

/** What a diff tab shows: one file, from the working copy or one commit. */
export interface GitDiffRequest {
  repoId: string
  worktreeId?: string
  path: string
  source: { kind: 'working'; staged: boolean } | { kind: 'commit'; sha: string }
}

export type Tab =
  | { id: 'overview'; kind: 'overview'; label: string }
  | { id: 'mission'; kind: 'mission'; label: string }
  | { id: string; kind: 'review'; label: string; taskId: string; workspaceId: string }
  | {
      id: string
      kind: 'diff'
      label: string
      workspaceId: string
      repoName?: string
      request: GitDiffRequest
    }
  | {
      id: string
      kind: 'terminal'
      label: string
      ptyId: string
      cwd: string
      repoName?: string
      workspaceId: string
    }
  | {
      id: string
      kind: 'editor'
      label: string
      path: string
      repoName?: string
      dirty?: boolean
      workspaceId: string
    }
  | { id: string; kind: 'browser'; label: string; url: string; workspaceId: string }

interface UiState {
  tabs: Tab[]
  activeTabId: string
  /** which panel the right sidebar shows (Orca-style: files ⇄ source control) */
  rightPanel: 'files' | 'git'
  /** per-workspace selected checkout for the git panel */
  gitTargets: Record<string, { repoId: string; worktreeId?: string }>
}

let state: UiState = {
  tabs: [{ id: 'overview', kind: 'overview', label: 'overview' }],
  activeTabId: 'overview',
  rightPanel: 'files',
  gitTargets: {}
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

/** tabs belonging to a workspace (overview + mission control are shared across all) */
export function tabsForWorkspace(tabs: Tab[], workspaceId: string): Tab[] {
  return tabs.filter(
    (t) => t.kind === 'overview' || t.kind === 'mission' || t.workspaceId === workspaceId
  )
}

export function activateTab(id: string): void {
  if (state.tabs.some((t) => t.id === id)) set({ ...state, activeTabId: id })
}

export function openReviewTab(workspaceId: string, taskId: string, label: string): void {
  const id = `review:${taskId}`
  if (!state.tabs.some((t) => t.id === id)) {
    set({
      ...state,
      tabs: [...state.tabs, { id, kind: 'review', label, taskId, workspaceId }],
      activeTabId: id
    })
  } else {
    activateTab(id)
  }
}

export function setRightPanel(mode: 'files' | 'git'): void {
  set({ ...state, rightPanel: mode })
}

/** Show the git panel in the right sidebar, optionally scoped to a checkout. */
export function openGitPanel(
  workspaceId: string,
  target?: { repoId: string; worktreeId?: string }
): void {
  set({
    ...state,
    rightPanel: 'git',
    gitTargets: target ? { ...state.gitTargets, [workspaceId]: target } : state.gitTargets
  })
}

/** Open a file diff (working copy or commit) as a center tab. */
export function openDiffTab(
  workspaceId: string,
  request: GitDiffRequest,
  repoName?: string
): void {
  const src =
    request.source.kind === 'commit'
      ? `c:${request.source.sha}`
      : request.source.staged
        ? 'staged'
        : 'working'
  const id = `diff:${workspaceId}:${request.repoId}:${request.worktreeId ?? ''}:${src}:${request.path}`
  const name = request.path.split('/').pop() ?? request.path
  const label =
    request.source.kind === 'commit'
      ? `${name} @ ${request.source.sha.slice(0, 7)}`
      : `${name} · ${request.source.staged ? 'staged' : 'changes'}`
  if (!state.tabs.some((t) => t.id === id)) {
    set({
      ...state,
      tabs: [...state.tabs, { id, kind: 'diff', label, workspaceId, repoName, request }],
      activeTabId: id
    })
  } else {
    activateTab(id)
  }
}

/** Cross-workspace singleton, like the overview — but closable. */
export function openMissionControl(): void {
  if (!state.tabs.some((t) => t.id === 'mission')) {
    set({
      ...state,
      tabs: [...state.tabs, { id: 'mission', kind: 'mission', label: 'mission control' }],
      activeTabId: 'mission'
    })
  } else {
    activateTab('mission')
  }
}

export function openTerminalTab(
  workspaceId: string,
  session: { id: string; label: string; cwd: string; repoName?: string }
): void {
  const id = `term:${session.id}`
  set({
    ...state,
    tabs: [
      ...state.tabs,
      {
        id,
        kind: 'terminal',
        label: session.label,
        ptyId: session.id,
        cwd: session.cwd,
        repoName: session.repoName,
        workspaceId
      }
    ],
    activeTabId: id
  })
}

export function openFileTab(workspaceId: string, path: string, repoName?: string): void {
  const id = `file:${workspaceId}:${path}`
  if (!state.tabs.some((t) => t.id === id)) {
    const label = path.split('/').pop() ?? path
    set({
      ...state,
      tabs: [...state.tabs, { id, kind: 'editor', label, path, repoName, workspaceId }],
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

export function openBrowserTab(workspaceId: string, url: string): void {
  const id = `browser:${++browserCounter}`
  let label: string
  try {
    label = new URL(url).host || url
  } catch {
    label = url
  }
  set({
    ...state,
    tabs: [...state.tabs, { id, kind: 'browser', label, url, workspaceId }],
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
  // fall back within the SAME workspace, else the overview
  const workspaceId = 'workspaceId' in tab ? tab.workspaceId : undefined
  const sibling = workspaceId
    ? [...tabs].reverse().find((t) => 'workspaceId' in t && t.workspaceId === workspaceId)
    : undefined
  set({
    ...state,
    tabs,
    activeTabId: state.activeTabId === id ? (sibling?.id ?? 'overview') : state.activeTabId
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
