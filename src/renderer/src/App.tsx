import { useEffect, useState } from 'react'
import { activeWorkspace, useAppState } from './store'
import { ReviewView } from './screens/ReviewView'
import { WorkspaceView } from './screens/WorkspaceView'
import { TerminalPanel } from './components/TerminalPanel'
import { useTerminalSessions } from './terminalSessions'

export default function App(): React.JSX.Element {
  const state = useAppState()
  const workspace = activeWorkspace(state)
  const [showTerminal, setShowTerminal] = useState(false)
  const [reviewTaskId, setReviewTaskId] = useState<string | null>(null)
  const sessions = useTerminalSessions()

  // launching an agent (or any terminal) reveals the panel
  useEffect(() => {
    if (sessions.length > 0) setShowTerminal(true)
  }, [sessions.length])

  return (
    <div className="flex h-screen flex-col">
      <header
        className="flex h-11 shrink-0 items-center gap-3 border-b border-border px-4"
        style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
      >
        <span className="pl-16 text-sm font-semibold tracking-wide">Gris ADE</span>
        <div
          className="ml-auto flex items-center gap-2"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          {state && state.workspaces.length > 0 && (
            <select
              className="rounded border border-input bg-transparent px-2 py-1 text-xs"
              value={state.activeWorkspaceId ?? ''}
              onChange={(e) =>
                void window.gris.invoke('workspace:setActive', { workspaceId: e.target.value })
              }
            >
              {state.workspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          )}
          <button
            className="rounded-md border border-border px-3 py-1 text-xs hover:bg-accent"
            onClick={() => void window.gris.invoke('workspace:pickAndAdd', undefined)}
          >
            Add workspace…
          </button>
          <button
            className="rounded-md border border-border px-3 py-1 text-xs hover:bg-accent"
            onClick={() => setShowTerminal((v) => !v)}
          >
            {showTerminal ? 'Hide terminal' : 'Terminal'}
          </button>
        </div>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto p-4">
        {workspace && reviewTaskId && workspace.tasks.some((t) => t.id === reviewTaskId) ? (
          <ReviewView
            workspace={workspace}
            task={workspace.tasks.find((t) => t.id === reviewTaskId)!}
            onClose={() => setReviewTaskId(null)}
          />
        ) : workspace && state ? (
          <WorkspaceView workspace={workspace} state={state} onReview={setReviewTaskId} />
        ) : (
          <div className="flex h-full items-center justify-center">
            <div className="text-center">
              <p className="mb-3 text-sm text-muted-foreground">
                Add a workspace folder to get started.
              </p>
              <button
                className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
                onClick={() => void window.gris.invoke('workspace:pickAndAdd', undefined)}
              >
                Add workspace…
              </button>
            </div>
          </div>
        )}
      </main>

      {showTerminal && workspace && (
        <div className="h-72 shrink-0 border-t border-border p-3">
          <TerminalPanel workspace={workspace} />
        </div>
      )}
    </div>
  )
}
