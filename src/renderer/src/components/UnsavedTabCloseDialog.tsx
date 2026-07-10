import { useEffect } from 'react'
import type { Tab } from '../uiStore'

/** Confirmation shared by the tab close button and Cmd+W. */
export function UnsavedTabCloseDialog({
  tab,
  onDiscard,
  onCancel
}: {
  tab: Extract<Tab, { kind: 'editor' }>
  onDiscard: () => void
  onCancel: () => void
}): React.JSX.Element {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onCancel])

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/60 p-6"
      role="presentation"
      onMouseDown={onCancel}
    >
      <div
        className="w-full max-w-sm rounded-xl border border-border bg-card p-4 shadow-2xl"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="unsaved-tab-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <h2 id="unsaved-tab-title" className="text-sm font-semibold">
          Close “{tab.label}” without saving?
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Your unsaved editor changes will be discarded.
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <button
            className="rounded-md border border-border px-3 py-1.5 text-xs hover:bg-accent"
            autoFocus
            onClick={onCancel}
          >
            Cancel
          </button>
          <button
            className="rounded-md bg-destructive px-3 py-1.5 text-xs font-medium text-destructive-foreground hover:opacity-90"
            onClick={onDiscard}
          >
            Close without saving
          </button>
        </div>
      </div>
    </div>
  )
}
