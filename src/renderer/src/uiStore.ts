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
  | { id: 'kanban'; kind: 'kanban'; label: string }
  | { id: string; kind: 'review'; label: string; taskId: string; workspaceId: string }
  | {
      id: string
      kind: 'diff'
      label: string
      workspaceId: string
      taskId?: string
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
      taskId?: string
    }
  | {
      id: string
      kind: 'editor'
      label: string
      path: string
      repoName?: string
      dirty?: boolean
      workspaceId: string
      taskId?: string
    }
  | { id: string; kind: 'browser'; label: string; url: string; workspaceId: string; taskId?: string }
  | {
      id: string
      kind: 'transcript'
      label: string
      sessionId: string
      workspaceId: string
      taskId?: string
    }

interface UiState {
  tabs: Tab[]
  activeTabId: string
  /** which panel the right sidebar shows (Orca-style: files ⇄ source control) */
  rightPanel: 'files' | 'git'
  /** per-workspace repo group to highlight/expand when the panel opens */
  gitFocus: Record<string, { repoId: string; worktreeId?: string }>
  layout: LayoutState
}

/** Panel sizing/visibility — the one piece of UI state persisted across
 *  reloads (localStorage; it is presentation, not app data). */
export interface LayoutState {
  leftWidth: number
  rightWidth: number
  leftCollapsed: boolean
  rightCollapsed: boolean
}

export const PANEL_LIMITS = {
  left: { min: 180, max: 480, initial: 256 },
  right: { min: 220, max: 600, initial: 320 }
} as const

const LAYOUT_KEY = 'gris.layout.v1'

const clamp = (v: number, side: 'left' | 'right'): number =>
  Math.round(Math.min(PANEL_LIMITS[side].max, Math.max(PANEL_LIMITS[side].min, v)))

function loadLayout(): LayoutState {
  const fallback: LayoutState = {
    leftWidth: PANEL_LIMITS.left.initial,
    rightWidth: PANEL_LIMITS.right.initial,
    leftCollapsed: false,
    rightCollapsed: false
  }
  try {
    const raw = localStorage.getItem(LAYOUT_KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as Partial<LayoutState>
    return {
      leftWidth: clamp(Number(parsed.leftWidth) || fallback.leftWidth, 'left'),
      rightWidth: clamp(Number(parsed.rightWidth) || fallback.rightWidth, 'right'),
      leftCollapsed: !!parsed.leftCollapsed,
      rightCollapsed: !!parsed.rightCollapsed
    }
  } catch {
    return fallback
  }
}

function saveLayout(layout: LayoutState): void {
  try {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout))
  } catch {
    // storage full/unavailable — layout just won't survive the reload
  }
}

let state: UiState = {
  tabs: [{ id: 'overview', kind: 'overview', label: 'overview' }],
  activeTabId: 'overview',
  rightPanel: 'files',
  gitFocus: {},
  layout: loadLayout()
}

export function setPanelWidth(side: 'left' | 'right', width: number): void {
  const layout = {
    ...state.layout,
    [side === 'left' ? 'leftWidth' : 'rightWidth']: clamp(width, side)
  }
  saveLayout(layout)
  set({ ...state, layout })
}

export function togglePanel(side: 'left' | 'right'): void {
  const key = side === 'left' ? 'leftCollapsed' : 'rightCollapsed'
  const layout = { ...state.layout, [key]: !state.layout[key] }
  saveLayout(layout)
  set({ ...state, layout })
}

/** The working context (workspace + task), mirrored from AppState by App.
 *  open* helpers stamp new tabs with it unless given an explicit taskId. */
let context: { workspaceId?: string; taskId?: string } = {}

export function syncContext(workspaceId?: string, taskId?: string): void {
  context = { workspaceId, taskId }
}

function contextTask(workspaceId: string, explicit?: string): string | undefined {
  return explicit ?? (context.workspaceId === workspaceId ? context.taskId : undefined)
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

/** tab's task context: review tabs belong to their task, others to where they were opened */
function taskOf(tab: Tab): string | undefined {
  return 'taskId' in tab ? tab.taskId : undefined
}

/** tabs belonging to the selected context — a task, or a workspace's primary
 *  checkouts (taskId undefined). Overview + mission control are shared. */
export function tabsForContext(tabs: Tab[], workspaceId: string, taskId?: string): Tab[] {
  return tabs.filter((t) => {
    if (t.kind === 'overview' || t.kind === 'mission' || t.kind === 'kanban') return true
    if (t.workspaceId !== workspaceId) return false
    return taskOf(t) === taskId
  })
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

/** Selecting a panel implies wanting to SEE it — un-collapse if needed. */
function revealedRightLayout(): LayoutState {
  if (!state.layout.rightCollapsed) return state.layout
  const layout = { ...state.layout, rightCollapsed: false }
  saveLayout(layout)
  return layout
}

export function setRightPanel(mode: 'files' | 'git'): void {
  set({ ...state, rightPanel: mode, layout: revealedRightLayout() })
}

/** Show the git panel (it follows the active task context); a target focuses a repo group. */
export function openGitPanel(
  workspaceId: string,
  target?: { repoId: string; worktreeId?: string }
): void {
  set({
    ...state,
    rightPanel: 'git',
    layout: revealedRightLayout(),
    gitFocus: target
      ? {
          ...state.gitFocus,
          [workspaceId]: { repoId: target.repoId, worktreeId: target.worktreeId }
        }
      : state.gitFocus
  })
}

/** Open a file diff (working copy or commit) as a center tab. */
export function openDiffTab(
  workspaceId: string,
  request: GitDiffRequest,
  repoName?: string,
  taskId?: string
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
      tabs: [
        ...state.tabs,
        {
          id,
          kind: 'diff',
          label,
          workspaceId,
          taskId: contextTask(workspaceId, taskId),
          repoName,
          request
        }
      ],
      activeTabId: id
    })
  } else {
    activateTab(id)
  }
}

/** Cross-workspace singleton, like mission control — closable. */
export function openKanban(): void {
  if (!state.tabs.some((t) => t.id === 'kanban')) {
    set({
      ...state,
      tabs: [...state.tabs, { id: 'kanban', kind: 'kanban', label: 'board' }],
      activeTabId: 'kanban'
    })
  } else {
    activateTab('kanban')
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
  session: { id: string; label: string; cwd: string; repoName?: string },
  taskId?: string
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
        workspaceId,
        taskId: contextTask(workspaceId, taskId)
      }
    ],
    activeTabId: id
  })
}

export function openFileTab(
  workspaceId: string,
  path: string,
  repoName?: string,
  taskId?: string
): void {
  const id = `file:${workspaceId}:${path}`
  if (!state.tabs.some((t) => t.id === id)) {
    const label = path.split('/').pop() ?? path
    set({
      ...state,
      tabs: [
        ...state.tabs,
        {
          id,
          kind: 'editor',
          label,
          path,
          repoName,
          workspaceId,
          taskId: contextTask(workspaceId, taskId)
        }
      ],
      activeTabId: id
    })
  } else {
    activateTab(id)
  }
}

/** Read-only view of a recorded agent-session transcript. */
export function openTranscriptTab(
  workspaceId: string,
  sessionId: string,
  label: string,
  taskId?: string
): void {
  const id = `transcript:${sessionId}`
  if (!state.tabs.some((t) => t.id === id)) {
    set({
      ...state,
      tabs: [
        ...state.tabs,
        {
          id,
          kind: 'transcript',
          label,
          sessionId,
          workspaceId,
          taskId: contextTask(workspaceId, taskId)
        }
      ],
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

export function openBrowserTab(workspaceId: string, url: string, taskId?: string): void {
  const id = `browser:${++browserCounter}`
  let label: string
  try {
    label = new URL(url).host || url
  } catch {
    label = url
  }
  set({
    ...state,
    tabs: [
      ...state.tabs,
      { id, kind: 'browser', label, url, workspaceId, taskId: contextTask(workspaceId, taskId) }
    ],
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
  // fall back within the SAME context (workspace + task), else the overview
  const workspaceId = 'workspaceId' in tab ? tab.workspaceId : undefined
  const sibling = workspaceId
    ? [...tabs]
        .reverse()
        .find(
          (t) =>
            'workspaceId' in t && t.workspaceId === workspaceId && taskOf(t) === taskOf(tab)
        )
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
