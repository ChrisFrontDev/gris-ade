import { useEffect, useRef, useState } from 'react'
import type { Tab } from '../uiStore'
import { closeTabs } from '../uiStore'
import {
  isDirtyEditorTab,
  tabIdsForCloseAction,
  type TabCloseAction
} from '../lib/tabInteractions'
import { cn } from '@/lib/utils'

const ACTIONS: Array<{
  action: TabCloseAction
  label: string
  shortcut?: string
  separator?: boolean
}> = [
  { action: 'close', label: 'Close', shortcut: '⌘W' },
  { action: 'close-others', label: 'Close Others' },
  { action: 'close-right', label: 'Close to the Right' },
  { action: 'close-saved', label: 'Close Saved', separator: true },
  { action: 'close-except-agents', label: 'Close All Except Agents' },
  { action: 'close-all', label: 'Close All', separator: true }
]

/** Native-feeling tab actions for one visible editor group. */
export function TabContextMenu({
  tab,
  tabs,
  point,
  onClose
}: {
  tab: Tab
  tabs: Tab[]
  point: { x: number; y: number }
  onClose: () => void
}): React.JSX.Element {
  const [confirmDirtyClose, setConfirmDirtyClose] = useState(false)
  const firstItem = useRef<HTMLButtonElement>(null)
  const width = 240
  const estimatedHeight = 250
  const left = Math.max(8, Math.min(point.x, window.innerWidth - width - 8))
  const top = Math.max(8, Math.min(point.y, window.innerHeight - estimatedHeight - 8))
  const dirtyCount = tabs.filter(isDirtyEditorTab).length

  useEffect(() => {
    firstItem.current?.focus()
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  function run(action: TabCloseAction): void {
    const ids = tabIdsForCloseAction(tabs, tab.id, action)
    if (ids.length === 0) return
    if (action === 'close' && isDirtyEditorTab(tab) && !confirmDirtyClose) {
      setConfirmDirtyClose(true)
      return
    }
    closeTabs(ids, { forceDirty: action === 'close' && isDirtyEditorTab(tab) })
    onClose()
  }

  return (
    <>
      <div className="fixed inset-0 z-[70]" onMouseDown={onClose} onContextMenu={onClose} />
      <div
        className="fixed z-[80] w-60 rounded-lg border border-white/10 bg-panel/95 p-1.5 shadow-2xl ring-1 ring-black/50 backdrop-blur-xl"
        style={{ left, top }}
        role="menu"
        aria-label={`Actions for ${tab.label}`}
      >
        {ACTIONS.map(({ action, label, shortcut, separator }, index) => {
          const ids = tabIdsForCloseAction(tabs, tab.id, action)
          const confirm = action === 'close' && confirmDirtyClose
          return (
            <div key={action}>
              {separator && <div className="my-1 border-t border-border" />}
              <button
                ref={index === 0 ? firstItem : undefined}
                className={cn(
                  'flex w-full items-center rounded-md px-2.5 py-1.5 text-left text-[13px] outline-none hover:bg-accent focus:bg-accent disabled:pointer-events-none disabled:opacity-35',
                  confirm && 'text-destructive hover:bg-destructive/15 focus:bg-destructive/15'
                )}
                role="menuitem"
                disabled={ids.length === 0}
                onClick={() => run(action)}
              >
                {confirm ? 'Close without Saving' : label}
                {shortcut && !confirm && (
                  <span className="ml-auto font-mono text-[11px] text-muted-foreground">
                    {shortcut}
                  </span>
                )}
              </button>
            </div>
          )
        })}
        {dirtyCount > 0 && (
          <p className="mt-1 border-t border-border px-2.5 pt-1.5 text-[10px] text-muted-foreground">
            Bulk actions keep {dirtyCount} unsaved {dirtyCount === 1 ? 'tab' : 'tabs'} open.
          </p>
        )}
      </div>
    </>
  )
}
