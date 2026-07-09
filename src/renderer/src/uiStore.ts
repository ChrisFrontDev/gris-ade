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

/** VS Code-style editor groups: 0 = left/only pane, 1 = right split pane. */
export type TabGroup = 0 | 1

interface UiState {
  tabs: Tab[]
  activeTabId: string
  /** which panel the right sidebar shows (Orca-style: files ⇄ source control) */
  rightPanel: 'files' | 'git'
  /** per-workspace repo group to highlight/expand when the panel opens */
  gitFocus: Record<string, { repoId: string; worktreeId?: string }>
  layout: LayoutState
  /** tabId → editor group; absent = group 0. The split EXISTS while any
   *  tab lives in group 1 and dissolves when the last one leaves. */
  groupOf: Record<string, TabGroup>
  /** last active tab per group (activeTabId = the focused group's) */
  activeByGroup: Partial<Record<TabGroup, string>>
  /** the group new tabs open into and keyboard actions target */
  focusedGroup: TabGroup
  /** left pane's share of the center width */
  splitRatio: number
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
  layout: loadLayout(),
  groupOf: {},
  activeByGroup: { 0: 'overview' },
  focusedGroup: 0,
  splitRatio: 0.5
}

export function groupOfTab(id: string): TabGroup {
  return state.groupOf[id] ?? 0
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
  const tab = state.tabs.find((t) => t.id === id)
  if (!tab) return
  const group = groupOfTab(id)
  set({
    ...state,
    activeTabId: id,
    focusedGroup: group,
    activeByGroup: { ...state.activeByGroup, [group]: id }
  })
}

/** Focus a pane without changing its active tab (click into empty space). */
export function focusGroup(group: TabGroup): void {
  if (state.focusedGroup === group) return
  const active = state.activeByGroup[group]
  set({
    ...state,
    focusedGroup: group,
    activeTabId: active ?? state.activeTabId
  })
}

export function setSplitRatio(ratio: number): void {
  set({ ...state, splitRatio: Math.min(0.8, Math.max(0.2, ratio)) })
}

/** Append + activate a new tab in the focused group. */
function openTab(tab: Tab): void {
  set({
    ...state,
    tabs: [...state.tabs, tab],
    activeTabId: tab.id,
    groupOf: { ...state.groupOf, [tab.id]: state.focusedGroup },
    activeByGroup: { ...state.activeByGroup, [state.focusedGroup]: tab.id }
  })
}

/**
 * Move a tab: to another group (split view) and/or before another tab in
 * the strip order. Activates the moved tab in its destination group.
 */
export function moveTab(id: string, opts: { toGroup?: TabGroup; beforeId?: string }): void {
  const tab = state.tabs.find((t) => t.id === id)
  if (!tab || opts.beforeId === id) return
  const group = opts.toGroup ?? groupOfTab(id)

  let tabs = state.tabs
  if (opts.beforeId !== undefined || opts.toGroup !== undefined) {
    tabs = tabs.filter((t) => t.id !== id)
    const at = opts.beforeId ? tabs.findIndex((t) => t.id === opts.beforeId) : -1
    if (at >= 0) tabs = [...tabs.slice(0, at), tab, ...tabs.slice(at)]
    else tabs = [...tabs, tab]
  }

  const groupOf = { ...state.groupOf, [id]: group }
  const activeByGroup = { ...state.activeByGroup, [group]: id }
  // the source group may keep its own active tab; if the moved tab WAS its
  // active one, fall back to that group's last remaining tab
  const source = groupOfTab(id)
  if (source !== group && state.activeByGroup[source] === id) {
    const remaining = tabs.filter((t) => (groupOf[t.id] ?? 0) === source)
    activeByGroup[source] = remaining[remaining.length - 1]?.id
  }

  set({
    ...state,
    tabs,
    groupOf,
    activeByGroup,
    focusedGroup: group,
    activeTabId: id
  })
}

export function openReviewTab(workspaceId: string, taskId: string, label: string): void {
  const id = `review:${taskId}`
  if (!state.tabs.some((t) => t.id === id)) {
    openTab({ id, kind: 'review', label, taskId, workspaceId })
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
    openTab({
      id,
      kind: 'diff',
      label,
      workspaceId,
      taskId: contextTask(workspaceId, taskId),
      repoName,
      request
    })
  } else {
    activateTab(id)
  }
}

/** Cross-workspace singleton, like mission control — closable. */
export function openKanban(): void {
  if (!state.tabs.some((t) => t.id === 'kanban')) {
    openTab({ id: 'kanban', kind: 'kanban', label: 'board' })
  } else {
    activateTab('kanban')
  }
}

/** Cross-workspace singleton, like the overview — but closable. */
export function openMissionControl(): void {
  if (!state.tabs.some((t) => t.id === 'mission')) {
    openTab({ id: 'mission', kind: 'mission', label: 'mission control' })
  } else {
    activateTab('mission')
  }
}

export function openTerminalTab(
  workspaceId: string,
  session: { id: string; label: string; cwd: string; repoName?: string },
  taskId?: string
): void {
  openTab({
    id: `term:${session.id}`,
    kind: 'terminal',
    label: session.label,
    ptyId: session.id,
    cwd: session.cwd,
    repoName: session.repoName,
    workspaceId,
    taskId: contextTask(workspaceId, taskId)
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
    openTab({
      id,
      kind: 'editor',
      label: path.split('/').pop() ?? path,
      path,
      repoName,
      workspaceId,
      taskId: contextTask(workspaceId, taskId)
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
    openTab({
      id,
      kind: 'transcript',
      label,
      sessionId,
      workspaceId,
      taskId: contextTask(workspaceId, taskId)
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
  openTab({ id, kind: 'browser', label, url, workspaceId, taskId: contextTask(workspaceId, taskId) })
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
  const group = groupOfTab(id)
  const tabs = state.tabs.filter((t) => t.id !== id)
  const groupOf = { ...state.groupOf }
  delete groupOf[id]

  // fall back within the SAME group, preferring the same context
  // (workspace + task); a workspace-less sibling (overview/mission/board)
  // is fine too; else the group goes empty (a split dissolves)
  const inGroup = [...tabs].reverse().filter((t) => (groupOf[t.id] ?? 0) === group)
  const workspaceId = 'workspaceId' in tab ? tab.workspaceId : undefined
  const sibling =
    inGroup.find(
      (t) => 'workspaceId' in t && t.workspaceId === workspaceId && taskOf(t) === taskOf(tab)
    ) ?? inGroup[0]

  const activeByGroup = { ...state.activeByGroup }
  if (activeByGroup[group] === id) activeByGroup[group] = sibling?.id
  const splitGone = !tabs.some((t) => (groupOf[t.id] ?? 0) === 1)
  const focusedGroup = splitGone ? 0 : state.focusedGroup

  set({
    ...state,
    tabs,
    groupOf,
    activeByGroup,
    focusedGroup,
    activeTabId:
      state.activeTabId === id
        ? (sibling?.id ?? activeByGroup[focusedGroup] ?? 'overview')
        : state.activeTabId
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
