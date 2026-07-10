import type {
  AgentSessionHistoryEntry,
  AgentSessionRecord,
  WorkspaceRoot
} from '@shared/types'

export interface AgentSessionListItem {
  session: AgentSessionRecord
  hasTranscript: boolean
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
        hasTranscript: durable?.hasTranscript ?? false
      }
    }),
    ...history
      .filter((entry) => !liveIds.has(entry.id))
      .map((entry) => ({ session: entry, hasTranscript: entry.hasTranscript }))
  ]
    .filter(
      ({ session }) =>
        session.workspaceId === workspaceId && (taskId === undefined || session.taskId === taskId)
    )
    .sort((a, b) => {
      if (a.session.status !== b.session.status) {
        return a.session.status === 'running' ? -1 : 1
      }
      return b.session.startedAt.localeCompare(a.session.startedAt)
    })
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
