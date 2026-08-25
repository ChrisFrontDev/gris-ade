import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ChevronDown,
  FileDiff,
  Loader2,
  MessageSquare,
  MoreHorizontal,
  Play,
  RefreshCw,
  SquareTerminal
} from 'lucide-react'
import { AGENT_CLIS, type AgentCli } from '@shared/agentCatalog'
import type {
  AgentScope,
  AgentSessionHistoryEntry,
  AgentSessionRecord,
  AgentTranscriptMessage,
  AppState,
  TaskRecord,
  WorkspaceRoot
} from '@shared/types'
import { agentSessionScope } from '@shared/agentScope'
import { cn } from '@/lib/utils'
import {
  agentSessionActivity,
  agentSessionActivityLabel,
  agentSessionCardTitle,
  agentSessionContextLabel,
  latestAgentTurns,
  relativeSessionTime,
  scopedAgentSessions
} from '@/lib/agentSessionList'
import {
  activateTab,
  openAgentReviewTab,
  openTerminalTab,
  openTranscriptTab,
  useUi
} from '../uiStore'
import { AgentLogo } from './AgentLogo'
import { AgentSessionMenu } from './AgentSessionMenu'
import { MoveAgentToWorktreeDialog } from './MoveAgentToWorktreeDialog'
import { PanelSwitch } from './PanelSwitch'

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
    return { role: 'Agent', text: 'Waiting for your response.' }
  }
  if (activity === 'working') {
    return {
      role: 'Agent',
      text:
        agentSessionScope(session).kind === 'primary'
          ? 'Working in the Primary checkout now.'
          : 'Working in the task worktree now.'
    }
  }
  if (session.status === 'running') {
    return { role: 'Agent', text: 'The latest turn is complete.' }
  }
  return { role: 'Agent', text: 'No provider conversation is available for this session.' }
}

function sessionState(session: AgentSessionRecord): {
  label: string
  dot: string
  text: string
} {
  if (session.status === 'exited' && session.exitCode === undefined) {
    return { label: 'Interrupted', dot: 'bg-amber-400', text: 'text-amber-300' }
  }
  if (session.status === 'exited' && session.exitCode !== 0) {
    return { label: 'Failed', dot: 'bg-destructive', text: 'text-destructive' }
  }
  const activity = agentSessionActivity(session)
  if (activity === 'needs-input') {
    return { label: 'Needs input', dot: 'bg-amber-400', text: 'text-amber-300' }
  }
  if (activity === 'working') {
    return { label: 'Working', dot: 'motion-safe:animate-pulse bg-emerald-400', text: 'text-emerald-300' }
  }
  return { label: 'Finished', dot: 'bg-muted-foreground/60', text: 'text-muted-foreground' }
}

function LatestTurns({
  sessionId,
  hasConversation,
  hasTranscript,
  canResume,
  resuming,
  onResume,
  canReview,
  onReview,
  onViewLog,
  resumeLabel
}: {
  sessionId: string
  hasConversation: boolean
  hasTranscript: boolean
  canResume: boolean
  resuming: boolean
  onResume: () => void
  canReview: boolean
  onReview: () => void
  onViewLog: () => void
  resumeLabel: string
}): React.JSX.Element {
  const [messages, setMessages] = useState<AgentTranscriptMessage[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setError(null)
    if (!hasConversation) {
      setMessages([])
      return () => {
        cancelled = true
      }
    }
    setMessages(null)
    void window.gris
      .invoke('agent:sessionTranscript', { id: sessionId })
      .then((transcript) => {
        if (!cancelled) setMessages(latestAgentTurns(transcript.structured?.messages ?? []))
      })
      .catch((cause) => {
        if (!cancelled) {
          setMessages([])
          setError(cause instanceof Error ? cause.message : String(cause))
        }
      })
    return () => {
      cancelled = true
    }
  }, [hasConversation, sessionId])

  return (
    <div className="mx-3 mb-4 overflow-hidden rounded-xl border border-white/[0.06] bg-[#111214] shadow-sm">
      <div className="px-3 py-3.5">
        <div className="mb-2.5 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.04em] text-muted-foreground">
          <MessageSquare size={13} strokeWidth={1.7} aria-hidden="true" />
          Latest turns
        </div>

        {messages === null ? (
          <div className="flex min-h-20 items-center justify-center text-[11px] text-muted-foreground">
            <Loader2 size={14} className="mr-2 animate-spin" /> Loading conversation…
          </div>
        ) : messages.length > 0 ? (
          <div className="space-y-1.5">
            {messages.map((message) => (
              <article
                key={message.id}
                className="rounded-[9px] border border-white/[0.07] bg-white/[0.025] px-3 py-2.5"
              >
                <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.035em] text-muted-foreground">
                  {message.role === 'assistant' ? 'Agent' : 'You'}
                </div>
                <p className="whitespace-pre-wrap break-words text-[12px] leading-[1.4] text-foreground/95">
                  {message.text}
                </p>
              </article>
            ))}
          </div>
        ) : (
          <div className="rounded-[9px] border border-white/[0.07] bg-white/[0.025] px-3 py-3 text-[11px] leading-relaxed text-muted-foreground">
            {error ?? 'Provider conversation unavailable. Terminal output is kept in View Log.'}
          </div>
        )}
      </div>

      <div className="flex items-center gap-2 border-t border-white/[0.06] px-3 py-2.5">
        <button
          className="inline-flex items-center gap-1.5 rounded-[7px] bg-foreground px-2.5 py-1.5 text-[11px] font-semibold text-background outline-none transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-35"
          disabled={!canResume || resuming}
          title={canResume ? `Resume this agent in ${resumeLabel}` : 'This session cannot be resumed'}
          onClick={onResume}
        >
          {resuming ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
          Resume in {resumeLabel}
        </button>
        <button
          className="inline-flex items-center gap-1.5 rounded-[7px] px-2 py-1.5 text-[11px] font-medium text-muted-foreground outline-none hover:bg-white/[0.05] hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-35"
          disabled={!hasTranscript}
          title="Open the recorded terminal replay"
          onClick={onViewLog}
        >
          <SquareTerminal size={13} /> View Log
        </button>
        <button
          className="inline-flex items-center gap-1.5 rounded-[7px] px-2 py-1.5 text-[11px] font-medium text-muted-foreground outline-none hover:bg-white/[0.05] hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-35"
          disabled={!canReview}
          title={
            canReview
              ? 'Review changes made after this agent launched'
              : 'No launch checkpoint is available for this session'
          }
          onClick={onReview}
        >
          <FileDiff size={13} /> Review changes
        </button>
      </div>
    </div>
  )
}

/** Orca-reference accordion for context-aware live and durable agent sessions. */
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
  const [actionError, setActionError] = useState<string | null>(null)
  const [now, setNow] = useState(Date.now())
  const [workspaceExpanded, setWorkspaceExpanded] = useState(true)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [menu, setMenu] = useState<{ sessionId: string; anchor: DOMRect } | null>(null)
  const [movingSession, setMovingSession] = useState<{
    sessionId: string
    title: string
  } | null>(null)
  const [resumingId, setResumingId] = useState<string | null>(null)
  const [sessionFilter, setSessionFilter] = useState<'all' | 'primary' | 'tasks'>('all')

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

  const sessions = useMemo(() => {
    const scoped = scopedAgentSessions(state.agentSessions, history, workspace.id, task?.id)
    if (task || sessionFilter === 'all') return scoped
    return scoped.filter(({ session }) => {
      const scope = agentSessionScope(session)
      return sessionFilter === 'primary' ? scope.kind === 'primary' : scope.kind === 'task'
    })
  }, [history, sessionFilter, state.agentSessions, task, workspace.id])
  const runningCount = sessions.filter(({ session }) => session.status === 'running').length

  useEffect(() => {
    if (runningCount === 0) return
    const timer = window.setInterval(() => void refresh(false), 5_000)
    return () => window.clearInterval(timer)
  }, [refresh, runningCount])

  function resumableScope(session: AgentSessionRecord): AgentScope | undefined {
    const scope = agentSessionScope(session)
    if (scope.kind === 'primary') return scope
    return workspace.tasks.some(
      (candidate) => candidate.id === scope.taskId && candidate.status === 'active'
    )
      ? scope
      : undefined
  }

  function contextTaskId(session: AgentSessionRecord): string | undefined {
    const scope = resumableScope(session)
    return scope?.kind === 'task' ? scope.taskId : undefined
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
    structuredTitle: string | undefined,
    initialMode: 'conversation' | 'terminal'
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

  async function reviewAgentChanges(
    session: AgentSessionRecord,
    title: string
  ): Promise<void> {
    setActionError(null)
    const scope = resumableScope(session)
    if (!scope || !session.launchCheckpoint) return
    const taskId = scope.kind === 'task' ? scope.taskId : undefined
    try {
      await window.gris.invoke('task:setActive', { workspaceId: workspace.id, taskId })
      openAgentReviewTab(workspace.id, taskId, session.id, `review · ${title}`)
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  async function resumeInContext(
    session: AgentSessionRecord,
    providerSessionId: string | undefined,
    repoName: string
  ): Promise<void> {
    setActionError(null)
    const hasTerminal = ui.tabs.some((tab) => tab.id === `term:${session.id}`)
    if (session.status === 'running') {
      if (hasTerminal) await openTerminal(session)
      return
    }
    const scope = resumableScope(session)
    if (!scope || !providerSessionId) return
    const taskId = scope.kind === 'task' ? scope.taskId : undefined
    setResumingId(session.id)
    try {
      await window.gris.invoke('task:setActive', { workspaceId: workspace.id, taskId })
      const resumed = await window.gris.invoke('agent:spawn', {
        workspaceId: workspace.id,
        scope,
        repoId: session.repoId,
        agent: session.agent,
        resumeSessionId: providerSessionId
      })
      openTerminalTab(
        workspace.id,
        { ...resumed, repoName, agent: session.agent },
        taskId
      )
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setResumingId(null)
    }
  }

  async function spawnInCurrentContext(agent: AgentCli): Promise<void> {
    setActionError(null)
    const scope: AgentScope = task
      ? { kind: 'task', taskId: task.id }
      : { kind: 'primary' }
    try {
      const spawned = await window.gris.invoke('agent:spawn', {
        workspaceId: workspace.id,
        scope,
        agent
      })
      openTerminalTab(workspace.id, { ...spawned, agent }, task?.id)
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : String(cause))
    }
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
    <>
      <aside className="relative flex w-full flex-col overflow-hidden border-l border-border bg-[#171819]">
      <div
        className="shrink-0 border-b border-white/[0.07]"
        style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
      >
        <div className="flex h-9 items-center gap-2 px-3">
          <button
            className="rounded p-0.5 text-muted-foreground outline-none hover:bg-white/[0.05] hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
            style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
            title={workspaceExpanded ? 'Collapse sessions' : 'Expand sessions'}
            aria-expanded={workspaceExpanded}
            onClick={() => setWorkspaceExpanded((value) => !value)}
          >
            <ChevronDown
              size={15}
              className={cn('transition-transform', !workspaceExpanded && '-rotate-90')}
            />
          </button>
          <h2 className="min-w-0 flex-1 truncate text-[13px] font-semibold tracking-[-0.01em]">
            {workspace.name}
          </h2>
          <div style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
            <PanelSwitch />
          </div>
        </div>
        <div
          className="flex h-8 items-center gap-1.5 px-3"
          data-panel-toolbar="agents"
        >
          {!task && (
            <select
              className="min-w-0 rounded border border-white/[0.08] bg-black/20 px-1.5 py-0.5 font-mono text-[9px] text-muted-foreground outline-none"
              style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
              value={sessionFilter}
              aria-label="Filter agent sessions by context"
              onChange={(event) =>
                setSessionFilter(event.target.value as 'all' | 'primary' | 'tasks')
              }
            >
              <option value="all">all contexts</option>
              <option value="primary">Primary</option>
              <option value="tasks">tasks</option>
            </select>
          )}
          <span className="ml-auto" />
          {AGENT_CLIS.map((agent) => (
            <button
              key={agent}
              className="inline-flex items-center gap-1 rounded border border-white/[0.08] px-1.5 py-0.5 font-mono text-[9px] text-muted-foreground outline-none hover:bg-white/[0.05] hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
              style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
              title={`Launch ${agent} at the ${task ? 'task' : 'Primary'} root`}
              onClick={() => void spawnInCurrentContext(agent)}
            >
              <AgentLogo agent={agent} size={10} /> {agent}
            </button>
          ))}
          <button
            className="rounded p-1 text-muted-foreground outline-none hover:bg-white/[0.05] hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
            style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
            title="Refresh agent sessions"
            onClick={() => void refresh()}
          >
            <RefreshCw size={12} className={cn(loading && 'animate-spin')} />
          </button>
          <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-black/35 px-2 text-[12px] font-semibold tabular-nums text-foreground">
            {sessions.length}
          </span>
        </div>
      </div>

      {actionError && (
        <div className="border-b border-destructive/20 bg-destructive/8 px-3 py-2 text-[11px] text-destructive">
          {actionError}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto">
        {!workspaceExpanded ? null : error ? (
          <p className="m-3 rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2 text-[11px] text-destructive">
            {error}
          </p>
        ) : loading && sessions.length === 0 ? (
          <div className="flex items-center px-4 py-5 text-[11px] text-muted-foreground">
            <Loader2 size={13} className="mr-2 animate-spin" /> Loading sessions…
          </div>
        ) : sessions.length === 0 ? (
          <div className="px-4 py-6 text-center">
            <p className="text-[12px] text-muted-foreground">
              {task ? 'No agents have run for this task.' : 'No agents have run in this workspace.'}
            </p>
            <p className="mt-1 text-[10px] text-muted-foreground/60">
              Launch Claude, Codex, or Kimi here, from the sidebar, or from the command launcher.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-white/[0.07]">
            {sessions.map(
              ({
                session,
                hasTranscript,
                transcriptBytes,
                outputLines,
                preview,
                structuredTitle,
                messageCount,
                hasStructuredTranscript,
                providerSessionId
              }) => {
                const title = agentSessionCardTitle(session, workspace, structuredTitle)
                const sessionScope = agentSessionScope(session)
                const taskRecord =
                  sessionScope.kind === 'task'
                    ? workspace.tasks.find((candidate) => candidate.id === sessionScope.taskId)
                    : undefined
                const worktree = taskRecord?.worktrees.find(
                  (candidate) => candidate.id === session.worktreeId
                )
                const repoName = session.repoId
                  ? (workspace.repos.find((repo) => repo.id === session.repoId)?.name ??
                    session.repoId.slice(0, 8))
                  : 'root'
                const hasTerminal = ui.tabs.some((tab) => tab.id === `term:${session.id}`)
                const isExpanded = expanded.has(session.id)
                const summary = previewParts(preview, session)
                const activityLabel = agentSessionActivityLabel(
                  messageCount,
                  outputLines,
                  transcriptBytes
                )
                const age = relativeSessionTime(
                  session.activityUpdatedAt ?? session.endedAt ?? session.startedAt,
                  now
                )
                const stateMeta = sessionState(session)
                const hasConversation = hasStructuredTranscript === true
                const primaryCanResume =
                  sessionScope.kind === 'primary' &&
                  (!session.repoId || workspace.repos.some((repo) => repo.id === session.repoId))
                const taskCanResume =
                  taskRecord?.status === 'active' &&
                  (session.repoId
                    ? taskRecord.worktrees.some(
                        (candidate) =>
                          candidate.repoId === session.repoId && candidate.setupState === 'ready'
                      )
                    : taskRecord.worktrees.some((candidate) => candidate.setupState === 'ready'))
                const canResume =
                  (session.status === 'running' && hasTerminal) ||
                  (session.status === 'exited' &&
                    !!providerSessionId &&
                    (primaryCanResume || !!taskCanResume))
                const resumeLabel = sessionScope.kind === 'primary' ? 'Primary' : 'Worktree'
                const contextLabel = agentSessionContextLabel(session, workspace)
                const primaryRepo =
                  sessionScope.kind === 'primary' && session.repoId
                    ? workspace.repos.find((repo) => repo.id === session.repoId)
                    : undefined
                const revealPath = worktree?.path ?? primaryRepo?.path
                const checkpointTargetsAvailable = session.launchCheckpoint?.repos.every(
                  (checkpointRepo) =>
                    workspace.repos.some((repo) => repo.id === checkpointRepo.repoId) &&
                    (!checkpointRepo.worktreeId ||
                      taskRecord?.worktrees.some(
                        (candidate) =>
                          candidate.id === checkpointRepo.worktreeId &&
                          candidate.setupState === 'ready'
                      ))
                )
                const canReview =
                  !!session.launchCheckpoint &&
                  !!resumableScope(session) &&
                  session.launchCheckpoint.repos.length > 0 &&
                  checkpointTargetsAvailable === true
                const canMoveToWorktree =
                  sessionScope.kind === 'primary' &&
                  session.status === 'exited' &&
                  !!session.launchCheckpoint?.repos.length &&
                  !!providerSessionId

                return (
                  <li key={session.id} className="bg-black/[0.025]">
                    <div className="flex min-h-10 items-center gap-1 px-3 py-1.5">
                      <button
                        className="min-w-0 flex-1 rounded-sm text-left outline-none focus-visible:ring-1 focus-visible:ring-ring"
                        title={isExpanded ? 'Hide latest turns' : 'Show latest turns'}
                        aria-expanded={isExpanded}
                        onClick={() => toggleExpanded(session.id)}
                      >
                        <h3 className="truncate text-[13px] font-medium tracking-[-0.01em] text-foreground">
                          {title}
                        </h3>
                      </button>
                      {canResume ? (
                        <button
                          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] bg-white/[0.07] text-foreground outline-none hover:bg-white/[0.11] focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-30"
                          disabled={!canResume || resumingId === session.id}
                          title={`Resume in ${resumeLabel}`}
                          aria-label={`Resume ${title} in ${resumeLabel}`}
                          onClick={() =>
                            void resumeInContext(session, providerSessionId, repoName)
                          }
                        >
                          {resumingId === session.id ? (
                            <Loader2 size={14} className="animate-spin" />
                          ) : (
                            <Play size={14} />
                          )}
                        </button>
                      ) : null}
                      <button
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-muted-foreground outline-none hover:bg-white/[0.05] hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
                        title={isExpanded ? 'Collapse session' : 'Expand session'}
                        aria-label={isExpanded ? `Collapse ${title}` : `Expand ${title}`}
                        onClick={() => toggleExpanded(session.id)}
                      >
                        <ChevronDown
                          size={15}
                          className={cn('transition-transform', isExpanded && 'rotate-180')}
                        />
                      </button>
                      <button
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-muted-foreground outline-none hover:bg-white/[0.05] hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
                        title="More session actions"
                        aria-label={`More actions for ${title}`}
                        onClick={(event) =>
                          setMenu({
                            sessionId: session.id,
                            anchor: event.currentTarget.getBoundingClientRect()
                          })
                        }
                      >
                        <MoreHorizontal size={16} />
                      </button>
                    </div>

                    {isExpanded ? (
                      <LatestTurns
                        sessionId={session.id}
                        hasConversation={hasConversation}
                        hasTranscript={hasTranscript}
                        canResume={canResume}
                        resuming={resumingId === session.id}
                        onResume={() =>
                          void resumeInContext(session, providerSessionId, repoName)
                        }
                        canReview={canReview}
                        onReview={() => void reviewAgentChanges(session, title)}
                        resumeLabel={resumeLabel}
                        onViewLog={() =>
                          void openTranscript(session, structuredTitle, 'terminal')
                        }
                      />
                    ) : (
                      <div className="px-3 pb-2.5">
                        <p
                          className="overflow-hidden text-[12.5px] leading-[1.35] text-muted-foreground"
                          style={{
                            display: '-webkit-box',
                            WebkitLineClamp: 2,
                            WebkitBoxOrient: 'vertical'
                          }}
                          title={`${summary.role}: ${summary.text}`}
                        >
                          <span className="font-medium text-foreground/75">{summary.role}:</span>{' '}
                          {summary.text}
                        </p>
                        <div className="mt-1.5 flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
                          <AgentLogo agent={session.agent} size={14} />
                          <span className="capitalize">{session.agent}</span>
                          <span className="rounded bg-white/[0.05] px-1 py-px font-mono text-[9px] text-foreground/70">
                            {contextLabel}
                          </span>
                          {activityLabel && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="shrink-0">{activityLabel}</span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span className="shrink-0">{age}</span>
                          <span aria-hidden="true">·</span>
                          <span className={cn('inline-flex min-w-0 items-center gap-1', stateMeta.text)}>
                            <span
                              className={cn('h-1.5 w-1.5 shrink-0 rounded-full', stateMeta.dot)}
                              aria-hidden="true"
                            />
                            <span className="truncate">{stateMeta.label}</span>
                          </span>
                        </div>
                      </div>
                    )}

                    {menu?.sessionId === session.id && (
                      <AgentSessionMenu
                        title={title}
                        anchor={menu.anchor}
                        hasTerminal={hasTerminal}
                        hasConversation={hasConversation}
                        hasTerminalReplay={hasTranscript}
                        canResume={canResume}
                        resuming={resumingId === session.id}
                        resumeLabel={resumeLabel}
                        canReview={canReview}
                        canMoveToWorktree={canMoveToWorktree}
                        canReveal={!!revealPath}
                        revealLabel={sessionScope.kind === 'primary' ? 'checkout' : 'worktree'}
                        onOpenTerminal={() => void openTerminal(session)}
                        onOpenConversation={() =>
                          void openTranscript(session, structuredTitle, 'conversation')
                        }
                        onOpenTerminalReplay={() =>
                          void openTranscript(session, structuredTitle, 'terminal')
                        }
                        onResume={() =>
                          void resumeInContext(session, providerSessionId, repoName)
                        }
                        onReview={() => void reviewAgentChanges(session, title)}
                        onMoveToWorktree={() =>
                          setMovingSession({ sessionId: session.id, title })
                        }
                        onReveal={() => {
                          if (revealPath) {
                            void window.gris.invoke('fs:reveal', { path: revealPath })
                          }
                        }}
                        onClose={() => setMenu(null)}
                      />
                    )}
                  </li>
                )
              }
            )}
          </ul>
        )}
      </div>

      </aside>
      {movingSession && (
        <MoveAgentToWorktreeDialog
          sessionId={movingSession.sessionId}
          sessionTitle={movingSession.title}
          onMoved={() => void refresh(false)}
          onClose={() => setMovingSession(null)}
        />
      )}
    </>
  )
}
