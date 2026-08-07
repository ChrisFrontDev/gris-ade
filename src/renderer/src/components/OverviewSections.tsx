import { useCallback, useEffect, useMemo, useState } from 'react'
import type { AgentSessionHistoryEntry, AppState, WorkspaceRoot } from '@shared/types'
import { AgentLogo } from '@/components/AgentLogo'
import { AttentionRow } from '@/components/AttentionRow'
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
  showDetectedSection,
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

function attentionText(item: AttentionItem): { name: string; detail: string; title?: string } {
  switch (item.kind) {
    case 'status-error':
      return { name: item.repoName, detail: 'git status failed', title: item.message }
    case 'approval':
      return {
        name: `${item.count} agent remote op${item.count === 1 ? '' : 's'}`,
        detail: 'waiting on approval — review in mission control'
      }
    case 'dirty':
      return {
        name: item.repoName,
        detail: `${item.changed} changed file${item.changed === 1 ? '' : 's'}`
      }
    case 'unpushed':
      return {
        name: item.repoName,
        detail: `${item.ahead} unpushed commit${item.ahead === 1 ? '' : 's'}`
      }
  }
}

/**
 * First-run bridge: a workspace with detected-but-unregistered repos. Rows
 * mirror the sidebar's detected grammar (hollow dot = not yet a pod marker)
 * and register through the same explicit per-path IPC — 'register all' is
 * simply N explicit registrations, surfaced as such.
 */
export function DetectedSection({ workspace }: { workspace: WorkspaceRoot }): React.JSX.Element | null {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!showDetectedSection(workspace)) return null
  const detected = workspace.detectedUnregistered

  async function register(path: string): Promise<void> {
    setError(null)
    try {
      await window.gris.invoke('repo:register', { workspaceId: workspace.id, path })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  async function registerAll(): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      for (const d of detected) {
        await window.gris.invoke('repo:register', { workspaceId: workspace.id, path: d.path })
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <SectionShell
      title="Detected — choose what to register"
      meta={detected.length > 0 ? `${detected.length} repo${detected.length === 1 ? '' : 's'}` : undefined}
    >
      {error && <p className="mb-2 rounded bg-destructive/10 p-2 text-xs text-destructive">{error}</p>}
      {detected.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No git repos found under this folder yet — nested repos are discovered automatically as
          they appear.
        </p>
      ) : (
        <>
          <ul className="space-y-1">
            {detected.map((d) => (
              <li key={d.path} className="flex items-center gap-2 px-2 py-1 text-xs">
                <span className="h-2 w-2 shrink-0 rounded-full border border-muted-foreground/40" />
                <span className="font-medium">{d.name}</span>
                <span className="truncate font-mono text-[10px] text-muted-foreground" title={d.path}>
                  {d.path}
                </span>
                {d.ignoredByParent && (
                  <span className="shrink-0 text-[10px] text-muted-foreground/70">
                    (ignored by parent)
                  </span>
                )}
                <button
                  className="ml-auto shrink-0 rounded bg-primary px-2 py-0.5 text-[11px] font-medium text-primary-foreground hover:opacity-90 disabled:opacity-40"
                  disabled={busy}
                  title="Explicitly register this repo — nothing is auto-registered"
                  onClick={() => void register(d.path)}
                >
                  register
                </button>
              </li>
            ))}
          </ul>
          {detected.length > 1 && (
            <button
              className="mt-2 rounded-md border border-border px-3 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
              disabled={busy}
              onClick={() => void registerAll()}
            >
              {busy ? 'Registering…' : `Register all ${detected.length} explicitly`}
            </button>
          )}
        </>
      )}
    </SectionShell>
  )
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
              <AttentionRow
                kind={item.kind}
                repoName={'repoName' in item ? item.repoName : undefined}
                title={text.name}
                detail={text.detail}
                tooltip={text.title}
                onClick={() =>
                  item.kind === 'approval'
                    ? openMissionControl()
                    : openGitPanel(workspace.id, { repoId: item.repoId })
                }
              />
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
