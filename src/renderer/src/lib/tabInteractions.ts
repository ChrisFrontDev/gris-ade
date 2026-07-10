import type { Tab } from '../uiStore'

export type TabCloseAction =
  | 'close'
  | 'close-others'
  | 'close-right'
  | 'close-saved'
  | 'close-except-agents'
  | 'close-all'

export type PaneDropRegion = 'left' | 'right' | 'top' | 'bottom' | 'center'

export interface RectLike {
  left: number
  top: number
  width: number
  height: number
}

export function isDirtyEditorTab(tab: Tab): boolean {
  return tab.kind === 'editor' && !!tab.dirty
}

export function isAgentTab(tab: Tab): boolean {
  return tab.kind === 'terminal' && tab.agent !== undefined
}

/**
 * Resolve one context-menu command against the tabs visible in a single
 * strip. Bulk actions always preserve unsaved editors; the caller provides
 * the separate, explicit confirmation for closing one dirty target.
 */
export function tabIdsForCloseAction(
  tabs: Tab[],
  targetId: string,
  action: TabCloseAction
): string[] {
  const targetIndex = tabs.findIndex((tab) => tab.id === targetId)
  if (targetIndex < 0) return []

  const closable = (tab: Tab): boolean => tab.kind !== 'overview'
  const bulkSafe = (tab: Tab): boolean => closable(tab) && !isDirtyEditorTab(tab)

  switch (action) {
    case 'close':
      return closable(tabs[targetIndex]) ? [targetId] : []
    case 'close-others':
      return tabs.filter((tab) => tab.id !== targetId && bulkSafe(tab)).map((tab) => tab.id)
    case 'close-right':
      return tabs
        .slice(targetIndex + 1)
        .filter(bulkSafe)
        .map((tab) => tab.id)
    case 'close-saved':
      return tabs
        .filter((tab) => tab.kind === 'editor' && !tab.dirty)
        .map((tab) => tab.id)
    case 'close-except-agents':
      return tabs.filter((tab) => bulkSafe(tab) && !isAgentTab(tab)).map((tab) => tab.id)
    case 'close-all':
      return tabs.filter(bulkSafe).map((tab) => tab.id)
  }
}

/** Nearest pane edge wins inside the threshold; the interior is a move. */
export function paneDropRegion(
  rect: RectLike,
  clientX: number,
  clientY: number,
  edgeThreshold = 0.25
): PaneDropRegion {
  if (rect.width <= 0 || rect.height <= 0) return 'center'
  const x = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
  const y = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height))
  const distances: Array<{ region: Exclude<PaneDropRegion, 'center'>; distance: number }> = [
    { region: 'left', distance: x },
    { region: 'right', distance: 1 - x },
    { region: 'top', distance: y },
    { region: 'bottom', distance: 1 - y }
  ]
  const nearest = distances.reduce((best, candidate) =>
    candidate.distance < best.distance ? candidate : best
  )
  return nearest.distance <= edgeThreshold ? nearest.region : 'center'
}
