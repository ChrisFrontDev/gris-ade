import { appendAudit } from '../commands/audit'
import { getState } from '../store'
import { onGitCall } from './exec'

/**
 * Governance bridge: user-initiated mutating git operations land in the
 * same JSONL audit log the agent shim writes to, so "what touched this
 * repo" has one answer. Reads (status/log/diff) are excluded to keep the
 * log meaningful. listBlockedOps only surfaces source:'shim' entries, so
 * nothing here can ever appear as an approval request.
 */

const AUDITED = new Set([
  'push',
  'pull',
  'fetch',
  'commit',
  'merge',
  'rebase',
  'switch',
  'checkout',
  'branch',
  'reset',
  'restore',
  'revert'
])

/** Best-effort attribution of a directory to a task worktree or repo. */
function attribute(dir: string): { taskId?: string; repoId?: string } {
  for (const workspace of getState().workspaces) {
    for (const task of workspace.tasks) {
      const worktree = task.worktrees.find((wt) => wt.path === dir)
      if (worktree) return { taskId: task.id, repoId: worktree.repoId }
    }
    const repo = workspace.repos.find((r) => r.path === dir)
    if (repo) return { repoId: repo.id }
  }
  return {}
}

export function registerGitAudit(): void {
  onGitCall((dir, args, result) => {
    const sub = args.find((a) => !a.startsWith('-'))
    if (!sub || !AUDITED.has(sub)) return
    void appendAudit({
      ts: new Date().toISOString(),
      source: 'git',
      ...attribute(dir),
      cwd: dir,
      command: `git ${args.join(' ')}`,
      exitCode: result.code
    }).catch(() => {
      /* audit is best-effort — never fail the operation itself */
    })
  })
}
