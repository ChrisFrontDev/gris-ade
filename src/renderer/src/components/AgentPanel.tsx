import { useCallback, useEffect, useMemo, useState } from 'react'
import { RefreshCw, ScrollText, SquareTerminal } from 'lucide-react'
import type {
  AgentSessionHistoryEntry,
  AgentSessionRecord,
  AppState,
  TaskRecord,
  WorkspaceRoot
} from '@shared/types'
import { cn } from '@/lib/utils'
import { agentSessionTitle, scopedAgentSessions } from '@/lib/agentSessionList'
import { repoColor } from '@/lib/repoHue'
import { activateTab, openTranscriptTab, useUi } from '../uiStore'
import { AgentLogo } from './AgentLogo'
import { PanelSwitch } from './PanelSwitch'

function durationLabel(session: AgentSessionRecord, now: number): string | undefined {
  const end =
    session.status === 'running'
      ? now
      : session.endedAt
        ? new Date(session.endedAt).getTime()
        : undefined
  if (end === undefined) return undefined
  const minutes = Math.max(0, Math.floor((end - new Date(session.startedAt).getTime()) / 60_000))
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`
}

function statusLabel(session: AgentSessionRecord, now: number): string {
  const duration = durationLabel(session, now)
  if (session.status === 'running') return `running ${duration ?? ''}`.trim()
  if (session.exitCode === undefined) return 'interrupted'
  if (session.exitCode !== 0) return `exit ${session.exitCode}`
  return duration ? `ran ${duration}` : 'completed'
}

/** Context-aware live + durable agent sessions in the right sidebar. */
export function AgentPanel({
  workspace,
  task,
  state
}: {
  workspace: WorkspaceRoot
  task?: TaskRecord
  state: AppState
}): React.JSX.Element {
  const ui = useUi()
  const [history, setHistory] = useState<AgentSessionHistoryEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [now, setNow] = useState(Date.now())

  const refresh = useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      const result = await window.gris.invoke('agent:sessionHistory', { limit: 100 })
      setHistory(result.sessions)
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }, [])

  const liveKey = state.agentSessions.map((session) => `${session.id}:${session.status}`).join(',')
  useEffect(() => {
    void refresh()
  }, [liveKey, refresh])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  const sessions = useMemo(
    () => scopedAgentSessions(state.agentSessions, history, workspace.id, task?.id),
    [history, state.agentSessions, task?.id, workspace.id]
  )
  const runningCount = sessions.filter(({ session }) => session.status === 'running').length

  function contextTaskId(session: AgentSessionRecord): string | undefined {
    return workspace.tasks.some(
      (candidate) => candidate.id === session.taskId && candidate.status === 'active'
    )
      ? session.taskId
      : undefined
  }

  async function openTerminal(session: AgentSessionRecord): Promise<void> {
    await window.gris.invoke('task:setActive', {
      workspaceId: workspace.id,
      taskId: contextTaskId(session)
    })
    activateTab(`term:${session.id}`)
  }

  async function openTranscript(session: AgentSessionRecord): Promise<void> {
    const taskId = contextTaskId(session)
    await window.gris.invoke('task:setActive', { workspaceId: workspace.id, taskId })
    openTranscriptTab(
      workspace.id,
      session.id,
      `${agentSessionTitle(session, workspace)} · transcript`,
      taskId
    )
  }

  return (
    <aside className="flex w-full flex-col border-l border-border bg-panel/60">
      <div
        className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-3"
        style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
      >
        <span className="truncate font-mono text-xs text-muted-foreground">{workspace.name}</span>
        <div className="ml-auto">
          <PanelSwitch />
        </div>
        <button
          className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          title="Refresh agent sessions"
          onClick={() => void refresh()}
        >
          <RefreshCw size={12} className={cn(loading && 'animate-spin')} />
        </button>
      </div>

      <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
        <span className="min-w-0 flex-1 truncate font-mono text-[11px]">
          {task ? `task · ${task.slug}` : 'all workspace sessions'}
        </span>
        {runningCount > 0 && (
          <span className="flex shrink-0 items-center gap-1 font-mono text-[10px] text-emerald-400">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
            {runningCount} running
          </span>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {error ? (
          <p className="rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-xs text-destructive">
            {error}
          </p>
        ) : loading && sessions.length === 0 ? (
          <p className="px-2 py-3 text-xs text-muted-foreground">Loading sessions…</p>
        ) : sessions.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border px-3 py-4 text-center">
            <p className="text-xs text-muted-foreground">
              {task ? 'No agents have run for this task.' : 'No agents have run in this workspace.'}
            </p>
            <p className="mt-1 text-[10px] text-muted-foreground/60">
              Launch Claude or Codex from a task worktree.
            </p>
          </div>
        ) : (
          <ul className="space-y-1.5">
            {sessions.map(({ session, hasTranscript }) => {
              const title = agentSessionTitle(session, workspace)
              const taskName =
                workspace.tasks.find((candidate) => candidate.id === session.taskId)?.slug ??
                session.taskId.slice(0, 8)
              const repoName = session.repoId
                ? (workspace.repos.find((repo) => repo.id === session.repoId)?.name ??
                  session.repoId.slice(0, 8))
                : 'root'
              const hasTerminal = ui.tabs.some((tab) => tab.id === `term:${session.id}`)
              const interrupted = session.status === 'exited' && session.exitCode === undefined
              const failed =
                session.status === 'exited' &&
                session.exitCode !== undefined &&
                session.exitCode !== 0
              return (
                <li
                  key={session.id}
                  className="rounded-lg border border-border bg-background/25 px-2.5 py-2"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={cn(
                        'h-2 w-2 shrink-0 rounded-full',
                        session.status === 'running' && 'animate-pulse bg-emerald-400',
                        interrupted && 'bg-amber-400/80',
                        failed && 'bg-destructive',
                        session.status === 'exited' &&
                          session.exitCode === 0 &&
                          'bg-muted-foreground/45'
                      )}
                    />
                    <AgentLogo agent={session.agent} size={13} />
                    <span className="min-w-0 flex-1 truncate text-xs font-medium" title={title}>
                      {title}
                    </span>
                    <span
                      className={cn(
                        'shrink-0 font-mono text-[9px] text-muted-foreground',
                        failed && 'text-destructive'
                      )}
                    >
                      {statusLabel(session, now)}
                    </span>
                  </div>
                  <div className="mt-1.5 flex min-w-0 items-center gap-1.5 pl-6">
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full"
                      style={{ background: repoColor(repoName) }}
                    />
                    <span
                      className="min-w-0 flex-1 truncate font-mono text-[9px] text-muted-foreground"
                      title={`${repoName} · ${taskName}`}
                    >
                      {repoName} · {taskName}
                    </span>
                    <button
                      className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-30"
                      disabled={!hasTerminal}
                      title={hasTerminal ? `Open terminal: ${title}` : 'Terminal tab is closed'}
                      aria-label={`Open terminal for ${title}`}
                      onClick={() => void openTerminal(session)}
                    >
                      <SquareTerminal size={12} />
                    </button>
                    <button
                      className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-30"
                      disabled={!hasTranscript}
                      title={hasTranscript ? `Open transcript: ${title}` : 'No transcript recorded'}
                      aria-label={`Open transcript for ${title}`}
                      onClick={() => void openTranscript(session)}
                    >
                      <ScrollText size={12} />
                    </button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </aside>
  )
}
