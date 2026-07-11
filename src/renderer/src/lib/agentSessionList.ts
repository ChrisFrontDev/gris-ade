import type {
  AgentSessionHistoryEntry,
  AgentSessionRecord,
  AgentTranscriptMessage,
  WorkspaceRoot
} from '@shared/types'

export interface AgentSessionListItem {
  session: AgentSessionRecord
  hasTranscript: boolean
  transcriptBytes?: number
  outputLines?: number
  preview?: string
  structuredTitle?: string
  messageCount?: number
  hasStructuredTranscript?: boolean
  providerSessionId?: string
}

export type AgentAttentionGroup = 'needs-input' | 'working' | 'recent'

/** Orca-style expanded rows intentionally show only the most recent conversation turns. */
export function latestAgentTurns(
  messages: AgentTranscriptMessage[],
  limit = 3
): AgentTranscriptMessage[] {
  const count = Math.max(0, limit)
  return count === 0 ? [] : messages.slice(-count)
}

/** Turn-level activity with a safe fallback for legacy session records. */
export function agentSessionActivity(
  session: AgentSessionRecord
): NonNullable<AgentSessionRecord['activity']> {
  if (session.status === 'exited') return 'finished'
  return session.activity ?? 'working'
}

export function agentAttentionGroup(session: AgentSessionRecord): AgentAttentionGroup {
  const activity = agentSessionActivity(session)
  return activity === 'needs-input' ? 'needs-input' : activity === 'working' ? 'working' : 'recent'
}

export function agentNeedsInputCount(
  sessions: AgentSessionRecord[],
  workspaceId: string | undefined,
  taskId?: string
): number {
  if (!workspaceId) return 0
  return sessions.filter(
    (session) =>
      session.workspaceId === workspaceId &&
      (taskId === undefined || session.taskId === taskId) &&
      agentAttentionGroup(session) === 'needs-input'
  ).length
}

const ATTENTION_RANK: Record<AgentAttentionGroup, number> = {
  'needs-input': 0,
  working: 1,
  recent: 2
}

/** Live records own status; durable history supplies transcripts across restarts. */
export function scopedAgentSessions(
  live: AgentSessionRecord[],
  history: AgentSessionHistoryEntry[],
  workspaceId: string,
  taskId?: string
): AgentSessionListItem[] {
  const historyById = new Map(history.map((entry) => [entry.id, entry]))
  const liveIds = new Set(live.map((entry) => entry.id))
  return [
    ...live.map((session) => {
      const durable = historyById.get(session.id)
      return {
        session: {
          ...durable,
          ...session,
          title: session.title ?? durable?.title
        },
        hasTranscript: durable?.hasTranscript ?? false,
        transcriptBytes: durable?.transcriptBytes,
        outputLines: durable?.outputLines,
        preview: durable?.preview,
        structuredTitle: durable?.structuredTitle,
        messageCount: durable?.messageCount,
        hasStructuredTranscript: durable?.hasStructuredTranscript,
        providerSessionId: session.providerSessionId ?? durable?.providerSessionId
      }
    }),
    ...history
      .filter((entry) => !liveIds.has(entry.id))
      .map((entry) => ({
        session: entry,
        hasTranscript: entry.hasTranscript,
        transcriptBytes: entry.transcriptBytes,
        outputLines: entry.outputLines,
        preview: entry.preview,
        structuredTitle: entry.structuredTitle,
        messageCount: entry.messageCount,
        hasStructuredTranscript: entry.hasStructuredTranscript,
        providerSessionId: entry.providerSessionId
      }))
  ]
    .filter(
      ({ session }) =>
        session.workspaceId === workspaceId && (taskId === undefined || session.taskId === taskId)
    )
    .sort((a, b) => {
      const attention =
        ATTENTION_RANK[agentAttentionGroup(a.session)] -
        ATTENTION_RANK[agentAttentionGroup(b.session)]
      if (attention !== 0) return attention
      const aTime = a.session.activityUpdatedAt ?? a.session.endedAt ?? a.session.startedAt
      const bTime = b.session.activityUpdatedAt ?? b.session.endedAt ?? b.session.startedAt
      return bTime.localeCompare(aTime)
    })
}

/** Card title favors a user/task concept over the agent's mechanical launch label. */
export function agentSessionCardTitle(
  session: AgentSessionRecord,
  workspace?: WorkspaceRoot,
  structuredTitle?: string
): string {
  if (structuredTitle?.trim()) return structuredTitle.trim()
  const explicit = session.title?.trim()
  if (explicit && !new RegExp(`^${session.agent}\\s*·`, 'i').test(explicit)) return explicit
  const task = workspace?.tasks.find((candidate) => candidate.id === session.taskId)
  return task?.title ?? agentSessionTitle(session, workspace)
}

export function agentSessionActivityLabel(
  messageCount?: number,
  outputLines?: number,
  transcriptBytes?: number
): string | undefined {
  if (messageCount !== undefined) return `${messageCount} ${messageCount === 1 ? 'msg' : 'msgs'}`
  if (outputLines !== undefined) return `${outputLines} ${outputLines === 1 ? 'line' : 'lines'}`
  if (transcriptBytes === undefined) return undefined
  return transcriptBytes < 1024
    ? `${transcriptBytes} B`
    : `${Math.max(1, Math.round(transcriptBytes / 1024))} KB`
}

export function relativeSessionTime(timestamp: string, now = Date.now()): string {
  const delta = Math.max(0, now - new Date(timestamp).getTime())
  const minutes = Math.floor(delta / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.floor(hours / 24)}d ago`
}

/** Older history has no stored title, so reconstruct the same label spawn uses. */
export function agentSessionTitle(
  session: AgentSessionRecord,
  workspace?: WorkspaceRoot
): string {
  if (session.title?.trim()) return session.title.trim()
  const task = workspace?.tasks.find((candidate) => candidate.id === session.taskId)
  if (session.repoId) {
    const repo = workspace?.repos.find((candidate) => candidate.id === session.repoId)
    return `${session.agent} · ${repo?.name ?? session.repoId.slice(0, 8)}`
  }
  if (task) return `${session.agent} · ${task.slug} (root)`
  return `${session.agent} · session ${session.id.slice(0, 8)}`
}
