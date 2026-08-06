import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import type { AgentSessionHistoryEntry, AppState, WorkspaceRoot } from '@shared/types'
import { AgentLogo } from '@/components/AgentLogo'
import { Chip } from '@/components/Chip'
import {
  agentAttentionGroup,
  agentSessionActivityLabel,
  agentSessionCardTitle,
  agentSessionContextLabel,
  relativeSessionTime,
  scopedAgentSessions
} from '@/lib/agentSessionList'
import {
  overviewAttentionItems,
  overviewTestOutcomes,
  type AttentionItem
} from '@/lib/overviewSignals'
import { repoColor } from '@/lib/repoHue'
import { openGitPanel, openMissionControl, setRightPanel } from '@/uiStore'

/**
 * The overview's lower half ("home berth"): what needs me → what happened
 * lately. Attention disappears when empty — never an "all clear" filler.
 */

function SectionShell({
  title,
  meta,
  children
}: {
  title: string
  meta?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section className="rounded-lg border border-border p-4">
      <div className="mb-2 flex items-center gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {meta && <span className="text-xs text-muted-foreground">{meta}</span>}
      </div>
      {children}
    </section>
  )
}

function attentionChip(item: AttentionItem): React.JSX.Element {
  switch (item.kind) {
    case 'status-error':
      return <Chip variant="danger">error</Chip>
    case 'pending-ops':
      return <Chip variant="pending">approval</Chip>
    case 'dirty':
      return <Chip variant="pending">dirty</Chip>
    case 'ahead':
      return <Chip variant="neutral">↑ {item.ahead}</Chip>
  }
}

function attentionText(item: AttentionItem): { name: string; detail: string; title?: string } {
  switch (item.kind) {
    case 'status-error':
      return { name: item.repoName, detail: 'git status failed', title: item.message }
    case 'pending-ops':
      return {
        name: `${item.count} agent remote op${item.count === 1 ? '' : 's'}`,
        detail: 'waiting on approval — review in mission control'
      }
    case 'dirty':
      return {
        name: item.repoName,
        detail: `${item.changed} changed file${item.changed === 1 ? '' : 's'}`
      }
    case 'ahead':
      return {
        name: item.repoName,
        detail: `${item.ahead} unpushed commit${item.ahead === 1 ? '' : 's'}`
      }
  }
}

export function AttentionSection({
  workspace,
  state
}: {
  workspace: WorkspaceRoot
  state: AppState
}): React.JSX.Element | null {
  const items = overviewAttentionItems(workspace, state)
  if (items.length === 0) return null
  return (
    <SectionShell title="Needs attention" meta={`${items.length}`}>
      <ul className="space-y-1">
        {items.map((item, i) => {
          const text = attentionText(item)
          return (
            <li key={`${item.kind}:${i}`}>
              <button
                className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs hover:bg-accent"
                title={text.title}
                onClick={() =>
                  item.kind === 'pending-ops'
                    ? openMissionControl()
                    : openGitPanel(workspace.id, { repoId: item.repoId })
                }
              >
                {'repoName' in item && (
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ background: repoColor(item.repoName) }}
                  />
                )}
                <span className="font-medium">{text.name}</span>
                <span className="truncate text-muted-foreground">{text.detail}</span>
                <span className="ml-auto flex shrink-0 items-center gap-1.5">
                  {attentionChip(item)}
                  <ArrowRight size={11} className="text-muted-foreground" />
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </SectionShell>
  )
}

export function ActivitySection({
  workspace,
  state
}: {
  workspace: WorkspaceRoot
  state: AppState
}): React.JSX.Element {
  const outcomes = overviewTestOutcomes(workspace, state.testStatus)
  const run = state.lastCommandRun
  const empty = outcomes.length === 0 && !run
  return (
    <SectionShell title="Recent activity" meta={empty ? undefined : `${outcomes.length} repo(s)`}>
      {empty ? (
        <p className="text-xs text-muted-foreground">
          No commands or tests run yet — run a repo's configured tests from its row in the table, or
          use the command runner.
        </p>
      ) : (
        <ul className="space-y-1">
          {run && (
            <li className="flex items-center gap-2 px-2 py-1 text-xs">
              <span className="truncate font-mono" title={run.label}>
                {run.label}
              </span>
              <span className="text-muted-foreground">
                {run.finished
                  ? `${run.results.filter((r) => r.exitCode === 0).length}/${run.results.length} targets ok`
                  : 'running…'}
              </span>
              <span className="ml-auto">
                <Chip variant={run.results.every((r) => r.exitCode === 0) ? 'ok' : 'danger'}>
                  {run.finished ? 'finished' : 'running'}
                </Chip>
              </span>
            </li>
          )}
          {outcomes.map((outcome) => (
            <li key={outcome.repoId} className="flex items-center gap-2 px-2 py-1 text-xs">
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ background: repoColor(outcome.repoName) }}
              />
              <span className="font-medium">{outcome.repoName}</span>
              <span className="text-muted-foreground">profile tests</span>
              <span className="ml-auto">
                <Chip variant={outcome.outcome === 'passed' ? 'ok' : 'danger'}>
                  {outcome.outcome}
                </Chip>
              </span>
            </li>
          ))}
        </ul>
      )}
    </SectionShell>
  )
}

export function SessionsSection({
  workspace,
  state
}: {
  workspace: WorkspaceRoot
  state: AppState
}): React.JSX.Element {
  const [history, setHistory] = useState<AgentSessionHistoryEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const liveKey = state.agentSessions
    .map((session) => `${session.id}:${session.status}:${session.activity ?? 'legacy'}`)
    .join(',')
  const refresh = useCallback(async (): Promise<void> => {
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
  useEffect(() => {
    void refresh()
  }, [liveKey, refresh])

  const sessions = useMemo(
    () => scopedAgentSessions(state.agentSessions, history, workspace.id).slice(0, 5),
    [state.agentSessions, history, workspace.id]
  )

  return (
    <SectionShell title="Recent agent sessions" meta={sessions.length > 0 ? 'latest 5' : undefined}>
      {error ? (
        <p className="text-xs text-destructive">Could not load session history: {error}</p>
      ) : loading && sessions.length === 0 ? (
        <p className="text-xs text-muted-foreground">Loading session history…</p>
      ) : sessions.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No agent sessions yet — launch claude, codex or kimi from the sidebar, or press ⌘K.
        </p>
      ) : (
        <ul className="space-y-1">
          {sessions.map((item) => {
            const { session } = item
            const group = agentAttentionGroup(session)
            const ts = session.activityUpdatedAt ?? session.endedAt ?? session.startedAt
            const detail = agentSessionActivityLabel(
              item.messageCount,
              item.outputLines,
              item.transcriptBytes
            )
            return (
              <li key={session.id}>
                <button
                  className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs hover:bg-accent"
                  title="Open the Agents panel"
                  onClick={() => setRightPanel('agents')}
                >
                  <AgentLogo agent={session.agent} size={12} />
                  <span className="truncate font-medium" title={agentSessionCardTitle(session, workspace, item.structuredTitle)}>
                    {agentSessionCardTitle(session, workspace, item.structuredTitle)}
                  </span>
                  <span className="shrink-0 text-muted-foreground">
                    {agentSessionContextLabel(session, workspace)}
                  </span>
                  <span className="ml-auto flex shrink-0 items-center gap-2 text-muted-foreground">
                    {detail && <span className="font-mono text-[10px]">{detail}</span>}
                    <Chip
                      variant={
                        group === 'needs-input' ? 'pending' : group === 'working' ? 'neutral' : 'ok'
                      }
                    >
                      {group === 'needs-input' ? 'needs input' : group}
                    </Chip>
                    <span className="font-mono text-[10px]">{relativeSessionTime(ts)}</span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </SectionShell>
  )
}
