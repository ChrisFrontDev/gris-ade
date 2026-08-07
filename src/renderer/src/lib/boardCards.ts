import { agentSessionScope } from '@shared/agentScope'
import type { AgentSessionRecord, RepoGitStatus, TaskRecord } from '@shared/types'
import { agentAttentionGroup } from './agentSessionList'

/**
 * Pure derivation for board cards — every badge/chip a card shows, decided
 * here so BoardCard stays presentation-only and the logic stays testable.
 * Live inputs only (worktreeGitStatus, agentSessions): a card never lies
 * from stale renderer memory.
 */

export type CardVerification = 'verified' | 'failed' | 'stale'

/**
 * Delivery verification bound to exact heads: a card is 'verified' only when
 * every ready worktree still sits on the verified head and all checks passed;
 * any later commit (or missing live status) makes the record 'stale';
 * matching heads with a failed/skipped check is 'failed'.
 */
export function cardVerification(
  task: TaskRecord,
  worktreeGitStatus: Record<string, RepoGitStatus>
): CardVerification | undefined {
  const verification = task.delivery?.verification
  if (!verification) return undefined
  const headsCurrent =
    task.worktrees.length > 0 &&
    task.worktrees.every((wt) => {
      const sha = worktreeGitStatus[wt.id]?.headSha
      return sha !== undefined && verification.heads[wt.repoId] === sha
    })
  if (!headsCurrent) return 'stale'
  return verification.checks.every((check) => check.status === 'passed') ? 'verified' : 'failed'
}

export interface CardAgentBadges {
  running: number
  needsInput: number
}

/** Agent badges scoped by the discriminated AgentScope (never the legacy
 *  taskId field): running count, and within it the needs-input count —
 *  an agent blocked on the user is the card's most urgent state. */
export function cardAgentBadges(
  sessions: AgentSessionRecord[],
  taskId: string
): CardAgentBadges {
  const scoped = sessions.filter((session) => {
    const scope = agentSessionScope(session)
    return scope.kind === 'task' && scope.taskId === taskId && session.status === 'running'
  })
  return {
    running: scoped.length,
    needsInput: scoped.filter((session) => agentAttentionGroup(session) === 'needs-input').length
  }
}

export interface CardRepoMeta {
  /** ready worktrees with uncommitted changes */
  dirty: number
  /** total unpushed commits across ready worktrees */
  ahead: number
}

/** One-line repo truth for a card; omitted from rendering when both are 0. */
export function cardRepoMeta(
  task: TaskRecord,
  worktreeGitStatus: Record<string, RepoGitStatus>
): CardRepoMeta {
  let dirty = 0
  let ahead = 0
  for (const wt of task.worktrees) {
    if (wt.setupState !== 'ready') continue
    const status = worktreeGitStatus[wt.id]
    if (status?.dirty) dirty += 1
    if (status) ahead += status.ahead
  }
  return { dirty, ahead }
}
