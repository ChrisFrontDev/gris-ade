import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Activity,
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  MoreHorizontal,
  RefreshCw,
  ScrollText,
  SquareTerminal,
  TriangleAlert
} from 'lucide-react'
import type {
  AgentSessionHistoryEntry,
  AgentSessionRecord,
  AppState,
  TaskRecord,
  WorkspaceRoot
} from '@shared/types'
import { cn } from '@/lib/utils'
import {
  agentAttentionGroup,
  agentSessionActivity,
  agentSessionActivityLabel,
  agentSessionCardTitle,
  relativeSessionTime,
  scopedAgentSessions
} from '@/lib/agentSessionList'
import { activateTab, openTranscriptTab, useUi } from '../uiStore'
import { AgentLogo } from './AgentLogo'
import { AgentSessionMenu } from './AgentSessionMenu'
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
  if (session.status === 'running') {
    const activity = agentSessionActivity(session)
    if (activity === 'needs-input') return 'needs input'
    if (activity === 'finished') return 'finished · terminal open'
    return `working ${duration ?? ''}`.trim()
  }
  if (session.exitCode === undefined) return 'interrupted'
  if (session.exitCode !== 0) return `failed · exit ${session.exitCode}`
  return duration ? `finished · ${duration}` : 'finished'
}

function previewParts(preview: string | undefined, session: AgentSessionRecord): {
  role: 'Agent' | 'You'
  text: string
} {
  if (preview) {
    const match = preview.match(/^(agent|assistant|you|user):\s*(.*)$/i)
    if (match) {
      return {
        role: /^(you|user)$/i.test(match[1]) ? 'You' : 'Agent',
        text: match[2]
      }
    }
    return { role: 'Agent', text: preview }
  }
  const activity = agentSessionActivity(session)
  if (activity === 'needs-input') {
    return { role: 'Agent', text: 'Waiting for your response in the live terminal.' }
  }
  if (activity === 'working') {
    return { role: 'Agent', text: 'Working now. Open the live terminal to follow its output.' }
  }
  if (session.status === 'running') {
    return { role: 'Agent', text: 'The latest turn is finished. The terminal remains available.' }
  }
  return {
    role: 'Agent',
    text: 'No provider conversation is available for this session.'
  }
}

function AgentStatusBadge({ session }: { session: AgentSessionRecord }): React.JSX.Element {
  const failed = session.status === 'exited' && session.exitCode !== undefined && session.exitCode !== 0
  const interrupted = session.status === 'exited' && session.exitCode === undefined
  const activity = agentSessionActivity(session)

  if (failed) {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-destructive/35 bg-destructive/10 px-1.5 py-0.5 font-mono text-[9px] text-destructive">
        <TriangleAlert size={10} aria-hidden="true" /> Failed
      </span>
    )
  }
  if (interrupted) {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-400/30 bg-amber-400/10 px-1.5 py-0.5 font-mono text-[9px] text-amber-300">
        <TriangleAlert size={10} aria-hidden="true" /> Interrupted
      </span>
    )
  }
  if (activity === 'needs-input') {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-400/35 bg-amber-400/10 px-1.5 py-0.5 font-mono text-[9px] text-amber-300">
        <CircleHelp size={10} aria-hidden="true" /> Needs input
      </span>
    )
  }
  if (activity === 'working') {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-1.5 py-0.5 font-mono text-[9px] text-emerald-300">
        <Activity size={10} className="motion-safe:animate-pulse" aria-hidden="true" /> Working
      </span>
    )
  }
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border bg-background/50 px-1.5 py-0.5 font-mono text-[9px] text-muted-foreground">
      <CheckCircle2 size={10} aria-hidden="true" /> Finished
    </span>
  )
}

function fullTimestamp(timestamp?: string): string {
  if (!timestamp) return '—'
  return new Date(timestamp).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  })
}

/** Reference-led, context-aware live + durable session history. */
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
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [menu, setMenu] = useState<{ sessionId: string; anchor: DOMRect } | null>(null)

  const refresh = useCallback(async (showLoading = true): Promise<void> => {
    if (showLoading) setLoading(true)
    try {
      const result = await window.gris.invoke('agent:sessionHistory', { limit: 100 })
      setHistory(result.sessions)
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (showLoading) setLoading(false)
    }
  }, [])

  const liveKey = state.agentSessions
    .map((session) => `${session.id}:${session.status}:${session.activity ?? 'legacy'}`)
    .join(',')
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
  const needsInputCount = sessions.filter(
    ({ session }) => agentAttentionGroup(session) === 'needs-input'
  ).length
  const workingCount = sessions.filter(
    ({ session }) => agentAttentionGroup(session) === 'working'
  ).length
  const sections = [
    {
      key: 'needs-input' as const,
      label: 'Needs you',
      items: sessions.filter(({ session }) => agentAttentionGroup(session) === 'needs-input')
    },
    {
      key: 'working' as const,
      label: 'Working',
      items: sessions.filter(({ session }) => agentAttentionGroup(session) === 'working')
    },
    {
      key: 'recent' as const,
      label: 'Recent',
      items: sessions.filter(({ session }) => agentAttentionGroup(session) === 'recent')
    }
  ]

  useEffect(() => {
    if (runningCount === 0) return
    const timer = window.setInterval(() => void refresh(false), 5_000)
    return () => window.clearInterval(timer)
  }, [refresh, runningCount])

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

  async function openTranscript(
    session: AgentSessionRecord,
    structuredTitle?: string,
    initialMode: 'conversation' | 'terminal' = 'conversation'
  ): Promise<void> {
    const taskId = contextTaskId(session)
    await window.gris.invoke('task:setActive', { workspaceId: workspace.id, taskId })
    openTranscriptTab(
      workspace.id,
      session.id,
      `${agentSessionCardTitle(session, workspace, structuredTitle)} · transcript`,
      taskId,
      initialMode
    )
  }

  function toggleExpanded(sessionId: string): void {
    setExpanded((previous) => {
      const next = new Set(previous)
      if (next.has(sessionId)) next.delete(sessionId)
      else next.add(sessionId)
      return next
    })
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
        <div className="flex shrink-0 items-center gap-2 font-mono text-[10px]">
          {needsInputCount > 0 && (
            <span className="flex items-center gap-1 text-amber-300">
              <CircleHelp size={10} aria-hidden="true" /> {needsInputCount} needs you
            </span>
          )}
          {workingCount > 0 && (
            <span className="flex items-center gap-1 text-emerald-300">
              <Activity size={10} className="motion-safe:animate-pulse" aria-hidden="true" />{' '}
              {workingCount} working
            </span>
          )}
          {needsInputCount === 0 && workingCount === 0 && sessions.length > 0 && (
            <span className="flex items-center gap-1 text-muted-foreground">
              <CheckCircle2 size={10} aria-hidden="true" /> caught up
            </span>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {error ? (
          <p className="m-2 rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-xs text-destructive">
            {error}
          </p>
        ) : loading && sessions.length === 0 ? (
          <p className="px-3 py-4 text-xs text-muted-foreground">Loading sessions…</p>
        ) : sessions.length === 0 ? (
          <div className="m-2 rounded-lg border border-dashed border-border px-3 py-4 text-center">
            <p className="text-xs text-muted-foreground">
              {task ? 'No agents have run for this task.' : 'No agents have run in this workspace.'}
            </p>
            <p className="mt-1 text-[10px] text-muted-foreground/60">
              Launch Claude or Codex from a task worktree.
            </p>
          </div>
        ) : (
          <div>
            {sections.map((section) =>
              section.items.length > 0 ? (
                <section key={section.key} aria-labelledby={`agent-section-${section.key}`}>
                  <div
                    id={`agent-section-${section.key}`}
                    className={cn(
                      'sticky top-0 z-10 flex items-center gap-2 border-y border-border/70 bg-panel/95 px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.12em] backdrop-blur',
                      section.key === 'needs-input'
                        ? 'text-amber-300'
                        : section.key === 'working'
                          ? 'text-emerald-300'
                          : 'text-muted-foreground'
                    )}
                  >
                    <span>{section.label}</span>
                    <span className="rounded bg-background/70 px-1.5 py-0.5 text-[8px] tabular-nums">
                      {section.items.length}
                    </span>
                  </div>
                  <ul className="divide-y divide-border/80">
                    {section.items.map(({
              session,
              hasTranscript,
              transcriptBytes,
              outputLines,
              preview,
              structuredTitle,
              messageCount,
              hasStructuredTranscript
            }) => {
              const title = agentSessionCardTitle(session, workspace, structuredTitle)
              const taskRecord = workspace.tasks.find((candidate) => candidate.id === session.taskId)
              const worktree = taskRecord?.worktrees.find(
                (candidate) => candidate.id === session.worktreeId
              )
              const repoName = session.repoId
                ? (workspace.repos.find((repo) => repo.id === session.repoId)?.name ??
                  session.repoId.slice(0, 8))
                : 'root'
              const taskName = taskRecord?.slug ?? session.taskId.slice(0, 8)
              const branch = worktree?.branch ?? (session.repoId ? repoName : 'task root')
              const hasTerminal = ui.tabs.some((tab) => tab.id === `term:${session.id}`)
              const isExpanded = expanded.has(session.id)
              const summary = previewParts(preview, session)
              const activityLabel = agentSessionActivityLabel(
                messageCount,
                outputLines,
                transcriptBytes
              )
              const turnActivity = agentSessionActivity(session)
              const age = relativeSessionTime(
                session.activityUpdatedAt ?? session.endedAt ?? session.startedAt,
                now
              )
              const interrupted = session.status === 'exited' && session.exitCode === undefined
              const failed =
                session.status === 'exited' &&
                session.exitCode !== undefined &&
                session.exitCode !== 0
              const hasConversation = hasStructuredTranscript === true
              const primaryIsConversation = turnActivity === 'finished' && hasConversation
              const primaryIsReplay =
                turnActivity === 'finished' && !hasConversation && hasTranscript
              const primaryUsesTranscript = primaryIsConversation || primaryIsReplay
              const primaryDisabled = primaryUsesTranscript ? !hasTranscript : !hasTerminal
              const primaryLabel =
                turnActivity === 'needs-input'
                  ? 'Respond'
                  : turnActivity === 'working'
                    ? 'Open'
                    : primaryIsConversation
                      ? 'Result'
                      : primaryIsReplay
                        ? 'Replay'
                        : 'Result'
              const PrimaryIcon = primaryIsConversation ? ScrollText : SquareTerminal
              return (
                <li
                  key={session.id}
                  className={cn(
                    'relative border-l-2 px-3 py-2.5 transition-colors hover:bg-accent/20',
                    turnActivity === 'needs-input' &&
                      'border-l-amber-400/80 bg-amber-400/[0.045]',
                    turnActivity === 'working' &&
                      'border-l-emerald-400/55 bg-emerald-400/[0.025]',
                    turnActivity === 'finished' && 'border-l-transparent bg-background/10'
                  )}
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    <button
                      className="flex min-w-0 flex-1 items-center gap-1.5 rounded-sm text-left outline-none focus-visible:ring-1 focus-visible:ring-ring"
                      title={isExpanded ? 'Hide session details' : 'Show session details'}
                      aria-label={isExpanded ? `Collapse ${title}` : `Expand ${title}`}
                      aria-expanded={isExpanded}
                      onClick={() => toggleExpanded(session.id)}
                    >
                      <AgentStatusBadge session={session} />
                      <h3 className="min-w-0 flex-1 truncate text-[12px] font-medium" title={title}>
                        {title}
                      </h3>
                      <ChevronDown
                        size={12}
                        className={cn(
                          'shrink-0 text-muted-foreground transition-transform',
                          isExpanded && 'rotate-180'
                        )}
                      />
                    </button>
                    <button
                      className={cn(
                        'inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-1 font-mono text-[9px] outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-30',
                        turnActivity === 'needs-input'
                          ? 'border-amber-400/35 bg-amber-400/10 text-amber-200 hover:bg-amber-400/15'
                          : 'border-border bg-background/60 text-foreground/80 hover:bg-accent'
                      )}
                      disabled={primaryDisabled}
                      title={
                        primaryDisabled
                          ? 'This session no longer has an available terminal or transcript'
                          : `${primaryLabel}: ${title}`
                      }
                      aria-label={`${primaryLabel}: ${title}`}
                      onClick={() => {
                        if (primaryIsConversation) {
                          void openTranscript(session, structuredTitle, 'conversation')
                        } else if (primaryIsReplay) {
                          void openTranscript(session, structuredTitle, 'terminal')
                        } else {
                          void openTerminal(session)
                        }
                      }}
                    >
                      <PrimaryIcon size={11} aria-hidden="true" /> {primaryLabel}
                    </button>
                    <button
                      className="rounded-md p-1.5 text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
                      title="More session actions"
                      aria-label={`More actions for ${title}`}
                      onClick={(event) =>
                        setMenu({
                          sessionId: session.id,
                          anchor: event.currentTarget.getBoundingClientRect()
                        })
                      }
                    >
                      <MoreHorizontal size={15} />
                    </button>
                  </div>

                  <p
                    className="mt-1 overflow-hidden text-[12px] leading-[1.45] text-muted-foreground"
                    style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}
                    title={`${summary.role}: ${summary.text}`}
                  >
                    <span
                      className={cn(
                        'font-medium text-foreground/75',
                        turnActivity === 'needs-input' && 'text-amber-200'
                      )}
                    >
                      {turnActivity === 'needs-input' ? 'Needs you' : summary.role}:
                    </span>{' '}
                    {summary.text}
                  </p>

                  <div className="mt-1.5 flex min-w-0 items-center gap-1.5 text-[10px] text-muted-foreground">
                    <AgentLogo agent={session.agent} size={13} />
                    <span className="capitalize">{session.agent}</span>
                    <span aria-hidden="true">·</span>
                    <span className="min-w-0 truncate" title={`${taskName} · ${repoName}`}>
                      {taskName} · {repoName}
                    </span>
                    {activityLabel && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="shrink-0">{activityLabel}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className="shrink-0">{age}</span>
                  </div>

                  {isExpanded && (
                    <div className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 border-t border-border/70 pt-2 font-mono text-[9px] leading-relaxed">
                      <span className="text-muted-foreground">status</span>
                      <span
                        className={cn(
                          'truncate',
                          turnActivity === 'needs-input' && 'text-amber-300',
                          turnActivity === 'working' && 'text-emerald-300',
                          interrupted && 'text-amber-400',
                          failed && 'text-destructive'
                        )}
                      >
                        {statusLabel(session, now)}
                      </span>
                      <span className="text-muted-foreground">scope</span>
                      <span className="truncate" title={`${workspace.name} · ${taskName} · ${repoName}`}>
                        {workspace.name} · {taskName} · {repoName}
                      </span>
                      <span className="text-muted-foreground">branch</span>
                      <span className="truncate" title={branch}>{branch}</span>
                      <span className="text-muted-foreground">started</span>
                      <span>{fullTimestamp(session.startedAt)}</span>
                      <span className="text-muted-foreground">updated</span>
                      <span>{fullTimestamp(session.activityUpdatedAt ?? session.endedAt)}</span>
                    </div>
                  )}

                  {menu?.sessionId === session.id && (
                    <AgentSessionMenu
                      title={title}
                      anchor={menu.anchor}
                      hasTerminal={hasTerminal}
                      hasConversation={hasConversation}
                      hasTerminalReplay={hasTranscript}
                      canReveal={!!worktree}
                      onOpenTerminal={() => void openTerminal(session)}
                      onOpenConversation={() =>
                        void openTranscript(session, structuredTitle, 'conversation')
                      }
                      onOpenTerminalReplay={() =>
                        void openTranscript(session, structuredTitle, 'terminal')
                      }
                      onReveal={() => {
                        if (worktree) void window.gris.invoke('fs:reveal', { path: worktree.path })
                      }}
                      onClose={() => setMenu(null)}
                    />
                  )}
                </li>
              )
                    })}
                  </ul>
                </section>
              ) : null
            )}
          </div>
        )}
      </div>
    </aside>
  )
}
