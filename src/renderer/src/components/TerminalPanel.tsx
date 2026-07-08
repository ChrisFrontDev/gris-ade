import { useEffect, useState } from 'react'
import type { WorkspaceRoot } from '@shared/types'
import { cn } from '@/lib/utils'
import {
  addTerminalSession,
  removeTerminalSession,
  useTerminalSessions
} from '../terminalSessions'
import { Term } from './Term'

/**
 * Tabbed terminals. Each tab is a PTY scoped to a repo's task worktree
 * (or the effective root) — the cwd is resolved in the main process by the
 * same function the command runner uses. Agent sessions launched from the
 * task panel appear here too via the shared session registry.
 */
export function TerminalPanel({ workspace }: { workspace: WorkspaceRoot }): React.JSX.Element {
  const sessions = useTerminalSessions()
  const [activeId, setActiveId] = useState<string | null>(null)

  // newly added sessions (incl. agent launches) become the active tab
  useEffect(() => {
    if (sessions.length > 0 && !sessions.some((s) => s.id === activeId)) {
      setActiveId(sessions[sessions.length - 1].id)
    }
  }, [sessions, activeId])

  async function open(repoId?: string): Promise<void> {
    const session = await window.gris.invoke('pty:openScoped', { workspaceId: workspace.id, repoId })
    addTerminalSession(session)
    setActiveId(session.id)
  }

  function close(id: string): void {
    removeTerminalSession(id)
  }

  const active = sessions.find((s) => s.id === activeId)

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-1 border-b border-border pb-2">
        {sessions.map((session) => (
          <div
            key={session.id}
            className={cn(
              'flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-xs',
              session.id === activeId ? 'bg-accent text-accent-foreground' : 'text-muted-foreground'
            )}
            onClick={() => setActiveId(session.id)}
            title={session.cwd}
          >
            {session.label}
            <button
              className="ml-1 opacity-60 hover:opacity-100"
              onClick={(e) => {
                e.stopPropagation()
                close(session.id)
              }}
            >
              ×
            </button>
          </div>
        ))}
        <div className="ml-auto flex items-center gap-1">
          <select
            className="rounded border border-input bg-transparent px-2 py-1 text-xs"
            value=""
            onChange={(e) => {
              const value = e.target.value
              if (value === '') return
              void open(value === '__root__' ? undefined : value)
            }}
          >
            <option value="">New terminal…</option>
            <option value="__root__">effective root</option>
            {workspace.repos.map((repo) => (
              <option key={repo.id} value={repo.id}>
                {repo.name}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="min-h-0 flex-1">
        {active ? (
          <Term key={active.id} ptyId={active.id} />
        ) : (
          <p className="p-4 text-xs text-muted-foreground">
            Open a terminal scoped to a repo worktree or the effective root.
          </p>
        )}
      </div>
    </div>
  )
}
