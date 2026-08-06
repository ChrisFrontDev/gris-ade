import { useEffect, useMemo, useState } from 'react'
import type {
  AgentSessionHistoryEntry,
  AgentSessionRecord,
  AppState,
  PendingRemoteOp,
  WorkspaceRoot
} from '@shared/types'
import { agentSessionScope } from '@shared/agentScope'
import { cn, plural } from '@/lib/utils'
import { agentSessionContextLabel } from '@/lib/agentSessionList'
import {
  collectAttention,
  rankAttention,
  resolveAttentionDestination,
  type AttentionItem
} from '@/lib/missionControl'
import { repoColor } from '@/lib/repoHue'
import { activateTab, openGitPanel, openReviewTab, openTranscriptTab, useUi } from '../uiStore'
import { AgentLogo } from '../components/AgentLogo'
import { Chip } from '../components/Chip'

const GIT_REFRESH_MS = 10_000

/** short form of an id whose owning record no longer exists */
const shortId = (id: string): string => `#${id.slice(0, 8)}`

/** Every jump selects the right working context first: a task, or primary. */
async function jumpToContext(workspaceId: string, taskId?: string): Promise<void> {
  await window.gris.invoke('task:setActive', { workspaceId, taskId })
}

/**
 * Cross-workspace overview: what is happening, what needs a human. A pure
 * projection of AppState — sessions/approvals/violations arrive via the
 * state push; git freshness comes from a slow poll while this tab is open.
 */
export function MissionControlView({ state }: { state: AppState }): React.JSX.Element {
  const ui = useUi()
  const [busyOp, setBusyOp] = useState<string | null>(null)
  const [history, setHistory] = useState<AgentSessionHistoryEntry[]>([])
  // re-render for live runtimes even when state doesn't change
  const [, setTick] = useState(0)

  // durable history from disk; refetch when the live list changes shape
  // (a session started or exited) so hasTranscript/exit info stays fresh
  const liveKey = state.agentSessions.map((s) => s.id + s.status).join(',')
  useEffect(() => {
    void window.gris
      .invoke('agent:sessionHistory', { limit: 100 })
      .then(({ sessions }) => setHistory(sessions))
      .catch(() => setHistory([]))
  }, [liveKey])

  useEffect(() => {
    const status = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void window.gris.invoke('git:refreshStatus', {})
      }
    }, GIT_REFRESH_MS)
    const clock = setInterval(() => setTick((t) => t + 1), 30_000)
    void window.gris.invoke('git:refreshStatus', {})
    return () => {
      clearInterval(status)
      clearInterval(clock)
    }
  }, [])

  const wsById = useMemo(() => {
    const map = new Map<string, WorkspaceRoot>()
    for (const ws of state.workspaces) map.set(ws.id, ws)
    return map
  }, [state.workspaces])

  const attention = rankAttention(collectAttention(state))
  const activeTasks = state.workspaces.flatMap((ws) =>
    ws.tasks.filter((t) => t.status === 'active').map((task) => ({ ws, task }))
  )
  const running = state.agentSessions.filter((s) => s.status === 'running')

  async function approve(op: PendingRemoteOp): Promise<void> {
    setBusyOp(op.ts + op.command)
    try {
      await window.gris.invoke('agent:approveRemote', {
        workspaceId: op.workspaceId,
        scope: op.scope,
        op: { ts: op.ts, command: op.command, cwd: op.cwd }
      })
    } finally {
      setBusyOp(null)
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex items-baseline gap-3">
        <h2 className="text-[15px] font-semibold">Mission control</h2>
        <span className="text-xs text-muted-foreground">
          {plural(state.workspaces.length, 'workspace')} ·{' '}
          {plural(activeTasks.length, 'active task')} · {plural(running.length, 'agent')} running
        </span>
      </div>

      {/* needs attention */}
      <section>
        <h3 className="mb-2 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
          Needs attention
        </h3>
        {attention.length === 0 && state.pendingRemoteOps.length === 0 ? (
          <p className="rounded-lg border border-border p-3 text-xs text-muted-foreground">
            All quiet — nothing needs you right now.
          </p>
        ) : (
          <ul className="space-y-1">
            {state.pendingRemoteOps.map((op) => {
              const ws = wsById.get(op.workspaceId)
              const opScope = op.scope
              const task =
                opScope.kind === 'task'
                  ? ws?.tasks.find((candidate) => candidate.id === opScope.taskId)
                  : undefined
              return (
                <li
                  key={op.ts + op.command}
                  className="flex items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs"
                >
                  <Chip variant="pending">approval</Chip>
                  <span className="truncate font-mono">{op.command}</span>
                  <span className="truncate text-muted-foreground">
                    {ws?.name ?? '?'} · {opScope.kind === 'primary' ? 'Primary' : (task?.slug ?? opScope.taskId)}
                  </span>
                  <button
                    className="ml-auto shrink-0 rounded bg-amber-500/90 px-2 py-0.5 text-[11px] font-medium text-black hover:bg-amber-400 disabled:opacity-40"
                    disabled={busyOp !== null}
                    onClick={() => void approve(op)}
                  >
                    {busyOp === op.ts + op.command ? 'running…' : 'approve & run once'}
                  </button>
                </li>
              )
            })}
            {attention.map((item) => (
              <li
                key={item.key}
                className="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-xs"
              >
                <Chip
                  variant={
                    item.kind === 'conflicts' ||
                    item.kind === 'setup-failed' ||
                    item.kind === 'agent-failed' ||
                    item.kind === 'status-error'
                      ? 'danger'
                      : item.kind === 'tests-failed' || item.kind === 'violation'
                        ? 'pending'
                        : 'neutral'
                  }
                >
                  {item.kind.replace('-', ' ')}
                </Chip>
                <span className="truncate">{item.title}</span>
                {item.detail && (
                  <span className="truncate text-muted-foreground" title={item.detail}>
                    {item.detail}
                  </span>
                )}
                <AttentionJump item={item} state={state} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* agent sessions: live list (authoritative for running) merged with
          the durable on-disk history that survives restarts */}
      <section>
        <h3 className="mb-2 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
          Agent sessions
        </h3>
        {(() => {
          const histById = new Map(history.map((h) => [h.id, h]))
          const liveIds = new Set(state.agentSessions.map((s) => s.id))
          const merged: Array<{
            session: AgentSessionRecord
            hasTranscript: boolean
            hasStructuredTranscript: boolean
          }> = [
            ...state.agentSessions.map((s) => ({
              session: s,
              hasTranscript: histById.get(s.id)?.hasTranscript ?? false,
              hasStructuredTranscript: histById.get(s.id)?.hasStructuredTranscript ?? false
            })),
            ...history
              .filter((h) => !liveIds.has(h.id))
              .map((h) => ({
                session: h,
                hasTranscript: h.hasTranscript,
                hasStructuredTranscript: h.hasStructuredTranscript ?? false
              }))
          ]
            .sort((a, b) => b.session.startedAt.localeCompare(a.session.startedAt))
            .slice(0, 50)
          return merged.length === 0 ? (
            <p className="rounded-lg border border-border p-3 text-xs text-muted-foreground">
              No agents have run yet. Launch one from Primary, a task, or the command launcher.
            </p>
          ) : (
            <ul className="space-y-1">
              {merged.map(({ session, hasTranscript, hasStructuredTranscript }) => (
                <SessionRow
                  key={session.id}
                  session={session}
                  state={state}
                  hasTab={ui.tabs.some((t) => t.id === `term:${session.id}`)}
                  hasTranscript={hasTranscript}
                  hasStructuredTranscript={hasStructuredTranscript}
                />
              ))}
            </ul>
          )
        })()}
      </section>

      <section>
        <h3 className="mb-2 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
          Primary checkouts
        </h3>
        <ul className="space-y-1">
          {state.workspaces.map((workspace) => {
            const statuses = workspace.repos
              .map((repo) => state.gitStatus[repo.id])
              .filter((status) => status !== undefined)
            const dirty = statuses.filter((status) => status.dirty).length
            const ahead = statuses.reduce((count, status) => count + status.ahead, 0)
            const conflicts = statuses.reduce(
              (count, status) => count + status.conflicted.length,
              0
            )
            return (
              <li
                key={workspace.id}
                className="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-xs"
              >
                <span className="font-medium">{workspace.name}</span>
                <span className="font-mono text-[10px] text-muted-foreground">
                  {plural(workspace.repos.length, 'repo')}
                  {dirty > 0 && ` · ${dirty} dirty`}
                  {ahead > 0 && ` · ${ahead} ahead`}
                  {conflicts > 0 && ` · ${conflicts} conflicted`}
                </span>
                <div className="ml-auto flex gap-1.5">
                  <button
                    className="rounded border border-border px-2 py-0.5 text-[11px] hover:bg-accent"
                    onClick={() =>
                      void jumpToContext(workspace.id).then(() =>
                        openReviewTab(workspace.id, undefined, 'review · Primary')
                      )
                    }
                  >
                    review
                  </button>
                  <button
                    className="rounded border border-border px-2 py-0.5 text-[11px] hover:bg-accent"
                    onClick={() => void jumpToContext(workspace.id)}
                  >
                    select
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      </section>

      {/* tasks board */}
      <section>
        <h3 className="mb-2 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
          Active tasks
        </h3>
        {activeTasks.length === 0 ? (
          <p className="rounded-lg border border-border p-3 text-xs text-muted-foreground">
            No active tasks.
          </p>
        ) : (
          <ul className="space-y-1">
            {activeTasks.map(({ ws, task }) => (
              <li
                key={task.id}
                className="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-xs"
              >
                <span className="font-medium">{task.title}</span>
                <span className="font-mono text-[10px] text-muted-foreground">{ws.name}</span>
                <span className="flex items-center gap-1">
                  {task.worktrees.map((wt) => {
                    const repo = ws.repos.find((r) => r.id === wt.repoId)
                    return (
                      <span
                        key={wt.id}
                        className={cn(
                          'inline-block h-2 w-2 rounded-full',
                          wt.setupState === 'ready' && 'bg-emerald-500',
                          wt.setupState === 'failed' && 'bg-destructive',
                          wt.setupState === 'pending' && 'bg-amber-500'
                        )}
                        title={`${repo?.name ?? wt.repoId} · ${wt.setupState}${
                          state.worktreeGitStatus[wt.id]?.dirty ? ' · dirty' : ''
                        }`}
                      />
                    )
                  })}
                </span>
                <div className="ml-auto flex gap-1.5">
                  <button
                    className="rounded border border-border px-2 py-0.5 text-[11px] hover:bg-accent"
                    onClick={() =>
                      void jumpToContext(ws.id, task.id).then(() =>
                        openReviewTab(ws.id, task.id, `review · ${task.slug}`)
                      )
                    }
                  >
                    review
                  </button>
                  <button
                    className="rounded border border-border px-2 py-0.5 text-[11px] hover:bg-accent"
                    title="make this task the working context"
                    onClick={() => void jumpToContext(ws.id, task.id)}
                  >
                    select
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

/** jump action per attention kind — resolves ids from the item key */
function AttentionJump({ item, state }: { item: AttentionItem; state: AppState }): React.JSX.Element | null {
  const ui = useUi()
  const destination = resolveAttentionDestination(item, state)

  if (destination?.gitTarget) {
    return (
      <JumpButton
        label="source control"
        onClick={() =>
          void jumpToContext(destination.workspaceId, destination.taskId).then(() =>
            openGitPanel(destination.workspaceId, destination.gitTarget!)
          )
        }
      />
    )
  }
  if (item.kind === 'agent-failed') {
    if (destination?.tabId && ui.tabs.some((tab) => tab.id === destination.tabId)) {
      return (
        <JumpButton
          label="open terminal"
          onClick={() =>
            void jumpToContext(destination.workspaceId, destination.taskId).then(() =>
              activateTab(destination.tabId!)
            )
          }
        />
      )
    }
    return <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">terminal closed</span>
  }
  if (destination?.overview) {
    return (
      <JumpButton
        label={item.kind === 'setup-failed' ? 'open task' : 'go to workspace'}
        onClick={() =>
          void jumpToContext(destination.workspaceId, destination.taskId).then(() =>
            activateTab('overview')
          )
        }
      />
    )
  }
  return null
}

function JumpButton({ label, onClick }: { label: string; onClick: () => void }): React.JSX.Element {
  return (
    <button
      className="ml-auto shrink-0 rounded border border-border px-2 py-0.5 text-[11px] hover:bg-accent"
      onClick={onClick}
    >
      {label}
    </button>
  )
}

function SessionRow({
  session,
  state,
  hasTab,
  hasTranscript,
  hasStructuredTranscript
}: {
  session: AgentSessionRecord
  state: AppState
  hasTab: boolean
  hasTranscript: boolean
  hasStructuredTranscript: boolean
}): React.JSX.Element {
  const ws = state.workspaces.find((w) => w.id === session.workspaceId)
  // no repoId = the agent runs at the task's effective root, not in one repo
  const repoName = session.repoId
    ? (ws?.repos.find((r) => r.id === session.repoId)?.name ?? shortId(session.repoId))
    : 'root'
  const scope = agentSessionScope(session)
  const task =
    scope.kind === 'task' ? ws?.tasks.find((candidate) => candidate.id === scope.taskId) : undefined
  const contextLabel = agentSessionContextLabel(session, ws)
  const taskId = scope.kind === 'task' && task?.status === 'active' ? scope.taskId : undefined
  // exited with no endedAt = the app quit before the exit event landed;
  // a now()-based duration would be fiction, so show none
  const endMs =
    session.status === 'running'
      ? Date.now()
      : session.endedAt
        ? new Date(session.endedAt).getTime()
        : undefined
  const minutes = endMs === undefined ? undefined : Math.floor((endMs - new Date(session.startedAt).getTime()) / 60_000)
  const runtime =
    minutes === undefined
      ? undefined
      : minutes >= 60
        ? `${Math.floor(minutes / 60)}h ${minutes % 60}m`
        : `${minutes}m`
  const interrupted = session.status === 'exited' && session.exitCode === undefined
  const failed = session.status === 'exited' && session.exitCode !== undefined && session.exitCode !== 0

  return (
    <li className="flex min-h-9 items-center gap-2 rounded-md border border-border px-3 py-2 text-xs">
      <span
        className={cn(
          'inline-block h-2 w-2 shrink-0 rounded-full',
          session.status === 'running' && 'animate-pulse bg-emerald-500',
          interrupted && 'bg-amber-500/70',
          failed && 'bg-destructive',
          session.status === 'exited' && session.exitCode === 0 && 'bg-muted-foreground/50'
        )}
        title={
          session.status === 'running'
            ? 'running'
            : interrupted
              ? 'interrupted — the app quit before the session ended'
              : `exited ${session.exitCode}`
        }
      />
      <span className="flex shrink-0 items-center gap-1.5 font-mono font-medium">
        <AgentLogo agent={session.agent} size={12} /> {session.agent}
      </span>
      <span
        className="flex items-center gap-1 truncate text-muted-foreground"
        title={`workspace ${session.workspaceId} · ${contextLabel}`}
      >
        {ws ? (
          <>
            <span
              className="h-1.5 w-1.5 shrink-0 rounded-full"
              style={{ background: repoColor(repoName) }}
            />
            {repoName} · {contextLabel} · {ws.name}
          </>
        ) : (
          <>removed workspace · {contextLabel}</>
        )}
      </span>
      <span className="shrink-0 whitespace-nowrap text-[10px] text-muted-foreground">
        {session.status === 'running'
          ? `running ${runtime}`
          : interrupted
            ? 'interrupted'
            : runtime
              ? `ran ${runtime}`
              : 'ended'}
        {failed && <span className="text-destructive"> · exit {session.exitCode}</span>}
      </span>
      <button
        className="ml-auto shrink-0 rounded border border-border px-2 py-0.5 text-[11px] hover:bg-accent disabled:opacity-40"
        disabled={!hasTab}
        title={hasTab ? 'open the terminal tab' : 'terminal tab was closed — the PTY is gone'}
        onClick={() =>
          void jumpToContext(session.workspaceId, taskId).then(() =>
            activateTab(`term:${session.id}`)
          )
        }
      >
        terminal
      </button>
      <button
        className="shrink-0 rounded border border-border px-2 py-0.5 text-[11px] hover:bg-accent disabled:opacity-40"
        disabled={!hasTranscript}
        title={
          hasTranscript
            ? hasStructuredTranscript
              ? 'open the provider conversation (survives restarts)'
              : 'open the recorded terminal replay (survives restarts)'
            : 'no conversation or terminal replay was recorded for this session'
        }
        onClick={() => {
          void jumpToContext(session.workspaceId, taskId).then(() =>
            openTranscriptTab(
              session.workspaceId,
              session.id,
              `${session.agent} · transcript`,
              taskId,
              hasStructuredTranscript ? 'conversation' : 'terminal'
            )
          )
        }}
      >
        {hasStructuredTranscript ? 'conversation' : 'replay'}
      </button>
    </li>
  )
}
