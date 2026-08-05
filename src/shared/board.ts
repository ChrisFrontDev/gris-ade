import type {
  AgentSessionRecord,
  BoardColumn,
  RepoGitStatus,
  TaskRecord
} from './types'
import { agentSessionScope } from './agentScope'

/**
 * Kanban column derivation — a product decision, like KIND_PRIORITY in
 * Mission Control: where should a task sit with no human input? First
 * match wins:
 *
 *   1. not active (cleaned/archived)        → done
 *   2. an agent is running for the task     → in-progress
 *   3. delivery confirmation still matches  → done
 *   4. work exists: a dirty/ahead worktree,
 *      or an agent has exited              → in-review
 *   5. otherwise                            → backlog
 *
 * Running beats dirty deliberately: an agent actively working shouldn't
 * sit in review. The exited-agent signal is transient (agentSessions is
 * stripped on persist), so after a restart in-review derives from git
 * state alone — consistent with "re-derive live state from reality".
 */
export function deriveColumn(
  task: TaskRecord,
  args: {
    worktreeGitStatus: Record<string, RepoGitStatus>
    agentSessions: AgentSessionRecord[]
  }
): BoardColumn {
  if (task.status !== 'active') return 'done'
  const sessions = args.agentSessions.filter((session) => {
    const scope = agentSessionScope(session)
    return scope.kind === 'task' && scope.taskId === task.id
  })
  if (sessions.some((s) => s.status === 'running')) return 'in-progress'
  const confirmedHeads = task.delivery?.confirmedHeads
  const confirmationCurrent =
    !!task.delivery?.confirmedAt &&
    !!confirmedHeads &&
    task.worktrees.length > 0 &&
    task.worktrees.every((worktree) => {
      const status = args.worktreeGitStatus[worktree.id]
      return !!status?.headSha && confirmedHeads[worktree.repoId] === status.headSha
    })
  if (confirmationCurrent) return 'done'
  const hasWork = task.worktrees.some((wt) => {
    const status = args.worktreeGitStatus[wt.id]
    return !!status && (status.dirty || status.ahead > 0)
  })
  if (hasWork || sessions.some((s) => s.status === 'exited')) return 'in-review'
  return 'backlog'
}

/** A manual pin holds only while the derived column is unchanged since the
 *  drag — one equality check, so stale pins can never survive a material
 *  state change. */
export function displayColumn(task: TaskRecord, derived: BoardColumn): BoardColumn {
  return task.board && task.board.derivedAtSet === derived ? task.board.column : derived
}
