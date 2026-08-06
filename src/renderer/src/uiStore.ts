import { useSyncExternalStore } from 'react'
import type { AgentCli } from '@shared/agentCatalog'
import { isDirtyEditorTab } from './lib/tabInteractions'
import { pathIsWithin, remapRenamedPath } from './lib/fileExplorer'
import { insertGridSibling, type GridNode } from './lib/gridModel'
import {
  createContextLayout,
  editorContextKey,
  MAIN_GROUP,
  switchContextLayout,
  type ContextLayoutState
} from './lib/contextLayout'

export type { GridNode } from './lib/gridModel'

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
  | {
      id: string
      kind: 'review'
      label: string
      taskId?: string
      workspaceId: string
      /** Set only for the immutable launch-checkpoint review lens. */
      sessionId?: string
    }
  | {
      id: string
      kind: 'finish'
      label: string
      taskId: string
      workspaceId: string
    }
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
      /** Present only for PTYs launched as managed agents. */
      agent?: AgentCli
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
      initialMode?: 'conversation' | 'terminal'
      modeRequestId?: number
      workspaceId: string
      taskId?: string
    }

/**
 * VS Code-style editor grid: a recursive tree of splits. A leaf IS an
 * editor group (its id is the group id tabs are assigned to); a split node
 * lays its children out in a row (side by side) or column (stacked), with
 * per-child fractional sizes. Any leaf can split again in either
 * direction — no depth or count limit. Leaves whose group loses its last
 * tab are pruned and single-child splits collapse.
 */
export type SplitEdge = 'left' | 'right' | 'top' | 'bottom'

export interface FileClipboard {
  sourceWorkspaceId: string
  path: string
  name: string
  kind: 'file' | 'dir'
}

const MIN_PANE_FRACTION = 0.1

export interface UiState {
  tabs: Tab[]
  activeTabId: string
  /** which tool the right sidebar shows */
  rightPanel: 'files' | 'git' | 'agents'
  /** explorer-internal copy source; survives panel/context switches for cross-workspace paste */
  fileClipboard?: FileClipboard
  /** per-workspace repo group to highlight/expand when the panel opens */
  gitFocus: Record<string, { repoId: string; worktreeId?: string }>
  layout: LayoutState
  grid: GridNode
  /** tabId → editor group (a grid leaf id); absent = the main group */
  groupOf: Record<string, string>
  /** last active tab per group (activeTabId = the focused group's) */
  activeByGroup: Record<string, string | undefined>
  /** the group new tabs open into and keyboard actions target */
  focusedGroup: string
  /** temporarily show ONE pane full-size; the grid stays intact (and its
   *  other panes stay mounted, just hidden) for an instant restore */
  maximizedGroup?: string
  /** editor layout currently selected by AppState's workspace/task context */
  contextKey?: string
  /** independent primary/task layouts; visited contexts stay mounted in App */
  contextLayouts: Record<string, ContextLayoutState>
}

export function gridLeaves(node: GridNode): string[] {
  return node.kind === 'leaf' ? [node.id] : node.children.flatMap(gridLeaves)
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
  grid: { id: MAIN_GROUP, kind: 'leaf' },
  groupOf: {},
  activeByGroup: { [MAIN_GROUP]: 'overview' },
  focusedGroup: MAIN_GROUP,
  contextLayouts: {}
}

export function groupOfTab(id: string): string {
  return state.groupOf[id] ?? MAIN_GROUP
}

function tabsInActiveContext(tabs = state.tabs): Tab[] {
  const active = activeContextSnapshot(state)
  return active ? tabsForContext(tabs, active.workspaceId, active.taskId) : tabs
}

let groupCounter = 0

/** Remove a leaf; collapse single-child splits; renormalize sizes. */
function removeLeaf(node: GridNode, leafId: string): GridNode | null {
  if (node.kind === 'leaf') return node.id === leafId ? null : node
  const children: GridNode[] = []
  const sizes: number[] = []
  node.children.forEach((child, i) => {
    const kept = removeLeaf(child, leafId)
    if (kept) {
      children.push(kept)
      sizes.push(node.sizes[i])
    }
  })
  if (children.length === 0) return null
  if (children.length === 1) return children[0]
  const total = sizes.reduce((a, b) => a + b, 0)
  return { ...node, children, sizes: sizes.map((s) => s / total) }
}

/** Drop leaves whose group holds no tabs at all (keeping at least one). */
function pruned(
  grid: GridNode,
  tabs: Tab[],
  groupOf: Record<string, string>
): { grid: GridNode; groups: Set<string> } {
  let next = grid
  for (const leaf of gridLeaves(grid)) {
    const occupied = tabs.some((t) => (groupOf[t.id] ?? MAIN_GROUP) === leaf)
    if (!occupied && gridLeaves(next).length > 1) next = removeLeaf(next, leaf) ?? next
  }
  return { grid: next, groups: new Set(gridLeaves(next)) }
}

function withoutTabs(
  layout: ContextLayoutState,
  tabs: Tab[],
  removedIds: Set<string>
): ContextLayoutState {
  const contextTabs = tabsForContext(tabs, layout.workspaceId, layout.taskId)
  const groupOf = { ...layout.groupOf }
  for (const id of removedIds) delete groupOf[id]
  const activeByGroup = { ...layout.activeByGroup }
  for (const group of gridLeaves(layout.grid)) {
    const activeId = activeByGroup[group]
    if (!activeId || !removedIds.has(activeId)) continue
    const inGroup = [...contextTabs]
      .reverse()
      .filter((tab) => (groupOf[tab.id] ?? MAIN_GROUP) === group)
    activeByGroup[group] = inGroup[0]?.id
  }
  const { grid, groups } = pruned(layout.grid, contextTabs, groupOf)
  const focusedGroup = groups.has(layout.focusedGroup)
    ? layout.focusedGroup
    : gridLeaves(grid)[0]
  return {
    ...layout,
    grid,
    groupOf,
    activeByGroup,
    focusedGroup,
    maximizedGroup:
      layout.maximizedGroup && groups.has(layout.maximizedGroup)
        ? layout.maximizedGroup
        : undefined,
    activeTabId: removedIds.has(layout.activeTabId)
      ? (activeByGroup[focusedGroup] ?? 'overview')
      : layout.activeTabId
  }
}

/** Resize a pair of siblings inside one split container. */
export function setGridSizes(containerId: string, index: number, first: number): void {
  const transform = (node: GridNode): GridNode => {
    if (node.kind === 'leaf') return node
    if (node.id !== containerId) {
      return { ...node, children: node.children.map(transform) }
    }
    const sizes = [...node.sizes]
    const pair = sizes[index] + sizes[index + 1]
    const a = Math.min(pair - MIN_PANE_FRACTION, Math.max(MIN_PANE_FRACTION, first))
    sizes[index] = a
    sizes[index + 1] = pair - a
    return { ...node, sizes }
  }
  set({ ...state, grid: transform(state.grid) })
}

/**
 * Split a group: its active tab moves into a new leaf beside it (row =
 * side by side, column = stacked). Needs ≥2 tabs — the source keeps one.
 */
export function splitGroup(groupId: string, direction: 'row' | 'column'): void {
  const tabId = state.activeByGroup[groupId]
  if (!tabId) return
  const groupTabs = tabsInActiveContext().filter(
    (tab) => (state.groupOf[tab.id] ?? MAIN_GROUP) === groupId
  )
  if (groupTabs.length < 2) return
  const newId = `g-${++groupCounter}`
  const grid = insertGridSibling(
    state.grid,
    groupId,
    { id: newId, kind: 'leaf' },
    direction,
    'after',
    `split-${++groupCounter}`
  )
  const remaining = groupTabs.filter((t) => t.id !== tabId)
  set({
    ...state,
    grid,
    groupOf: { ...state.groupOf, [tabId]: newId },
    activeByGroup: {
      ...state.activeByGroup,
      [groupId]: remaining[remaining.length - 1]?.id,
      [newId]: tabId
    },
    focusedGroup: newId,
    // splitting means wanting to SEE both panes
    maximizedGroup: undefined,
    activeTabId: tabId
  })
}

/**
 * Split an arbitrary dragged tab beside a target pane. Unlike splitGroup,
 * the tab does not need to be active and may come from another pane.
 */
export function splitTab(id: string, targetGroup: string, edge: SplitEdge): void {
  const tab = state.tabs.find((candidate) => candidate.id === id)
  if (!tab || !gridLeaves(state.grid).includes(targetGroup)) return
  const source = groupOfTab(id)
  const sourceTabs = tabsInActiveContext().filter((candidate) => groupOfTab(candidate.id) === source)
  // A split needs a tab on each side. Moving a group's only tab beside itself
  // would immediately create an empty pane, so treat it as a no-op.
  if (source === targetGroup && sourceTabs.length < 2) return

  const direction = edge === 'left' || edge === 'right' ? 'row' : 'column'
  const placement = edge === 'left' || edge === 'top' ? 'before' : 'after'
  const newGroup = `g-${++groupCounter}`
  const inserted = insertGridSibling(
    state.grid,
    targetGroup,
    { id: newGroup, kind: 'leaf' },
    direction,
    placement,
    `split-${++groupCounter}`
  )
  const groupOf = { ...state.groupOf, [id]: newGroup }
  const activeByGroup = { ...state.activeByGroup, [newGroup]: id }
  if (state.activeByGroup[source] === id) {
    const remaining = tabsInActiveContext().filter(
      (candidate) => candidate.id !== id && (groupOf[candidate.id] ?? MAIN_GROUP) === source
    )
    activeByGroup[source] = remaining[remaining.length - 1]?.id
  }

  const { grid } = pruned(inserted, tabsInActiveContext(), groupOf)
  set({
    ...state,
    grid,
    groupOf,
    activeByGroup,
    focusedGroup: newGroup,
    maximizedGroup: undefined,
    activeTabId: id
  })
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
  if (!workspaceId) return
  const key = editorContextKey(workspaceId, taskId)
  if (state.contextKey === key) return
  const switched = switchContextLayout(
    state.contextLayouts,
    activeContextSnapshot(state),
    workspaceId,
    taskId
  )
  const active = switched.active
  set({
    ...state,
    contextKey: active.key,
    contextLayouts: switched.layouts,
    grid: active.grid,
    groupOf: active.groupOf,
    activeByGroup: active.activeByGroup,
    focusedGroup: active.focusedGroup,
    maximizedGroup: active.maximizedGroup,
    activeTabId: active.activeTabId
  })
}

function contextTask(workspaceId: string, explicit?: string): string | undefined {
  return explicit ?? (context.workspaceId === workspaceId ? context.taskId : undefined)
}

const listeners = new Set<() => void>()

function activeContextSnapshot(source: UiState): ContextLayoutState | undefined {
  if (!source.contextKey) return undefined
  const metadata = source.contextLayouts[source.contextKey]
  if (!metadata) return undefined
  return {
    ...metadata,
    grid: source.grid,
    groupOf: source.groupOf,
    activeByGroup: source.activeByGroup,
    focusedGroup: source.focusedGroup,
    maximizedGroup: source.maximizedGroup,
    activeTabId: source.activeTabId
  }
}

function set(next: UiState): void {
  const active = activeContextSnapshot(next)
  state = active
    ? { ...next, contextLayouts: { ...next.contextLayouts, [active.key]: active } }
    : next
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

/** Read-only snapshot for renderer diagnostics and state-model tests. */
export function getUiSnapshot(): Readonly<UiState> {
  return state
}

/** tab's task context: review tabs belong to their task, others to where they were opened */
function taskOf(tab: Tab): string | undefined {
  return 'taskId' in tab ? tab.taskId : undefined
}

function contextKeyOfTab(tab: Tab): string | undefined {
  return 'workspaceId' in tab
    ? editorContextKey(tab.workspaceId, taskOf(tab))
    : state.contextKey
}

function layoutForTab(tab: Tab): ContextLayoutState | undefined {
  const key = contextKeyOfTab(tab)
  if (!key) return undefined
  if (key === state.contextKey) return activeContextSnapshot(state)
  if (state.contextLayouts[key]) return state.contextLayouts[key]
  return 'workspaceId' in tab ? createContextLayout(tab.workspaceId, taskOf(tab)) : undefined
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
  const key = contextKeyOfTab(tab)
  const layout = layoutForTab(tab)
  if (key && layout && key !== state.contextKey) {
    const group = layout.groupOf[id] ?? MAIN_GROUP
    const updated = {
      ...layout,
      activeTabId: id,
      focusedGroup: group,
      activeByGroup: { ...layout.activeByGroup, [group]: id }
    }
    set({
      ...state,
      contextLayouts: { ...state.contextLayouts, [key]: updated }
    })
    return
  }
  const group = layout?.groupOf[id] ?? groupOfTab(id)
  set({
    ...state,
    activeTabId: id,
    focusedGroup: group,
    activeByGroup: { ...state.activeByGroup, [group]: id }
  })
}

/** Toggle one pane between full-size and its place in the grid. */
export function toggleMaximizedGroup(group: string): void {
  const maximizedGroup = state.maximizedGroup === group ? undefined : group
  set({
    ...state,
    maximizedGroup,
    focusedGroup: group,
    activeTabId: state.activeByGroup[group] ?? state.activeTabId
  })
}

/** Focus a pane without changing its active tab (click into empty space). */
export function focusGroup(group: string): void {
  if (state.focusedGroup === group) return
  const active = state.activeByGroup[group]
  set({
    ...state,
    focusedGroup: group,
    activeTabId: active ?? state.activeTabId
  })
}

/** Append + activate a new tab in the focused group. */
function openTab(tab: Tab): void {
  const key = contextKeyOfTab(tab)
  const target = layoutForTab(tab)
  if (key && target && key !== state.contextKey) {
    const group = target.focusedGroup
    const updated: ContextLayoutState = {
      ...target,
      activeTabId: tab.id,
      groupOf: { ...target.groupOf, [tab.id]: group },
      activeByGroup: { ...target.activeByGroup, [group]: tab.id }
    }
    set({
      ...state,
      tabs: [...state.tabs, tab],
      contextLayouts: { ...state.contextLayouts, [key]: updated }
    })
    return
  }
  set({
    ...state,
    tabs: [...state.tabs, tab],
    activeTabId: tab.id,
    groupOf: { ...state.groupOf, [tab.id]: state.focusedGroup },
    activeByGroup: { ...state.activeByGroup, [state.focusedGroup]: tab.id }
  })
}

/**
 * Move a tab: to another group (grid pane) and/or before another tab in
 * the strip order. Activates the moved tab in its destination group; a
 * source group left empty is pruned from the grid.
 */
export function moveTab(id: string, opts: { toGroup?: string; beforeId?: string }): void {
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
    const remaining = tabsInActiveContext(tabs).filter(
      (candidate) => (groupOf[candidate.id] ?? MAIN_GROUP) === source
    )
    activeByGroup[source] = remaining[remaining.length - 1]?.id
  }

  const { grid, groups } = pruned(state.grid, tabsInActiveContext(tabs), groupOf)
  set({
    ...state,
    tabs,
    grid,
    groupOf,
    activeByGroup,
    focusedGroup: groups.has(group) ? group : gridLeaves(grid)[0],
    maximizedGroup:
      state.maximizedGroup && groups.has(state.maximizedGroup) ? state.maximizedGroup : undefined,
    activeTabId: id
  })
}

export function openReviewTab(
  workspaceId: string,
  taskId: string | undefined,
  label: string
): void {
  const id = `review:${workspaceId}:${taskId ?? 'primary'}`
  if (!state.tabs.some((t) => t.id === id)) {
    openTab({ id, kind: 'review', label, taskId, workspaceId })
  } else {
    activateTab(id)
  }
}

export function openFinishTaskTab(workspaceId: string, taskId: string, label: string): void {
  const id = `finish:${workspaceId}:${taskId}`
  if (!state.tabs.some((tab) => tab.id === id)) {
    openTab({ id, kind: 'finish', label, taskId, workspaceId })
  } else {
    activateTab(id)
  }
}

export function openAgentReviewTab(
  workspaceId: string,
  taskId: string | undefined,
  sessionId: string,
  label: string
): void {
  const id = `review-agent:${sessionId}`
  if (!state.tabs.some((tab) => tab.id === id)) {
    openTab({ id, kind: 'review', label, taskId, workspaceId, sessionId })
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

export function setRightPanel(mode: 'files' | 'git' | 'agents'): void {
  const revealed = revealedRightLayout()
  // Rich session rows need enough width for a title plus their four actions.
  // Users may still resize narrower after opening the panel.
  const layout =
    mode === 'agents' && revealed.rightWidth < 320
      ? { ...revealed, rightWidth: 320 }
      : revealed
  if (layout !== revealed) saveLayout(layout)
  set({ ...state, rightPanel: mode, layout })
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
  session: {
    id: string
    label: string
    cwd: string
    repoName?: string
    agent?: AgentCli
  },
  taskId?: string
): void {
  openTab({
    id: `term:${session.id}`,
    kind: 'terminal',
    label: session.label,
    ptyId: session.id,
    cwd: session.cwd,
    repoName: session.repoName,
    agent: session.agent,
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
  const existing = state.tabs.find(
    (tab) => tab.kind === 'editor' && tab.workspaceId === workspaceId && tab.path === path
  )
  if (existing) {
    activateTab(existing.id)
    return
  }
  const id = `file:${workspaceId}:${path}`
  openTab({
    id,
    kind: 'editor',
    label: path.split('/').pop() ?? path,
    path,
    repoName,
    workspaceId,
    taskId: contextTask(workspaceId, taskId)
  })
}

export function editorTabsForPath(workspaceId: string, path: string): Tab[] {
  return state.tabs.filter(
    (tab) =>
      tab.kind === 'editor' && tab.workspaceId === workspaceId && pathIsWithin(tab.path, path)
  )
}

/** Keep mounted editor models and dirty buffers attached to their renamed disk paths. */
export function renameEditorPaths(workspaceId: string, oldPath: string, newPath: string): void {
  set({
    ...state,
    tabs: state.tabs.map((tab) => {
      if (tab.kind !== 'editor' || tab.workspaceId !== workspaceId) return tab
      const path = remapRenamedPath(tab.path, oldPath, newPath)
      return path === tab.path ? tab : { ...tab, path, label: path.split('/').pop() ?? path }
    })
  })
}

export function closeEditorTabsForPath(workspaceId: string, path: string): void {
  closeTabs(
    editorTabsForPath(workspaceId, path).map((tab) => tab.id),
    { forceDirty: true }
  )
}

export function setFileClipboard(clipboard?: FileClipboard): void {
  set({ ...state, fileClipboard: clipboard })
}

export function remapFileClipboard(workspaceId: string, oldPath: string, newPath: string): void {
  const clipboard = state.fileClipboard
  if (!clipboard || clipboard.sourceWorkspaceId !== workspaceId) return
  const path = remapRenamedPath(clipboard.path, oldPath, newPath)
  if (path === clipboard.path) return
  set({
    ...state,
    fileClipboard: { ...clipboard, path, name: path.split('/').pop() ?? path }
  })
}

export function clearFileClipboardForPath(workspaceId: string, path: string): void {
  const clipboard = state.fileClipboard
  if (
    clipboard?.sourceWorkspaceId === workspaceId &&
    pathIsWithin(clipboard.path, path)
  ) {
    set({ ...state, fileClipboard: undefined })
  }
}

/** Read-only view of a recorded agent-session transcript. */
export function openTranscriptTab(
  workspaceId: string,
  sessionId: string,
  label: string,
  taskId?: string,
  initialMode: 'conversation' | 'terminal' = 'conversation'
): void {
  const id = `transcript:${sessionId}`
  if (!state.tabs.some((t) => t.id === id)) {
    openTab({
      id,
      kind: 'transcript',
      label,
      sessionId,
      initialMode,
      modeRequestId: 0,
      workspaceId,
      taskId: contextTask(workspaceId, taskId)
    })
  } else {
    set({
      ...state,
      tabs: state.tabs.map((tab) =>
        tab.id === id && tab.kind === 'transcript'
          ? { ...tab, initialMode, modeRequestId: (tab.modeRequestId ?? 0) + 1 }
          : tab
      )
    })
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

/** Close multiple tabs in one transaction so pane pruning and focus settle once. */
export function closeTabs(ids: string[], options: { forceDirty?: boolean } = {}): void {
  const requested = new Set(ids)
  const removed = state.tabs.filter(
    (tab) =>
      requested.has(tab.id) &&
      tab.kind !== 'overview' &&
      (options.forceDirty || !isDirtyEditorTab(tab))
  )
  if (removed.length === 0) return
  const removedIds = new Set(removed.map((tab) => tab.id))
  for (const tab of removed) {
    if (tab.kind === 'terminal') void window.gris.invoke('pty:dispose', { id: tab.ptyId })
  }

  const tabs = state.tabs.filter((tab) => !removedIds.has(tab.id))
  const contextLayouts: Record<string, ContextLayoutState> = {}
  for (const [key, layout] of Object.entries(state.contextLayouts)) {
    contextLayouts[key] = withoutTabs(layout, tabs, removedIds)
  }
  const current = activeContextSnapshot(state)
  const active = current ? withoutTabs(current, tabs, removedIds) : undefined
  if (active) contextLayouts[active.key] = active

  set({
    ...state,
    tabs,
    contextLayouts,
    grid: active?.grid ?? state.grid,
    groupOf: active?.groupOf ?? state.groupOf,
    activeByGroup: active?.activeByGroup ?? state.activeByGroup,
    focusedGroup: active?.focusedGroup ?? state.focusedGroup,
    maximizedGroup: active?.maximizedGroup,
    activeTabId: active?.activeTabId ?? state.activeTabId
  })
}

export function closeTab(id: string, forceDirty = false): void {
  closeTabs([id], { forceDirty })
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
