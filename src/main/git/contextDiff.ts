import type { AgentScope, DiffFileEntry, GitTarget, WorkspaceRoot } from '@shared/types'
import { listChangedFiles } from './diff'
import { runGit } from './exec'

export interface ContextRepoDiff {
  repoId: string
  repoName: string
  target: GitTarget
  overrideKey: string
  recordedBase: string
  files: DiffFileEntry[]
}

/** Shared Primary/task review projection. Every target originates from the
 * registered workspace model; callers cannot inject an arbitrary path. */
export async function listContextDiffs(
  workspace: WorkspaceRoot,
  scope: AgentScope,
  baseOverrides?: Record<string, string>
): Promise<ContextRepoDiff[]> {
  const task =
    scope.kind === 'task'
      ? workspace.tasks.find((candidate) => candidate.id === scope.taskId)
      : undefined
  if (scope.kind === 'task' && !task) throw new Error(`Unknown task: ${scope.taskId}`)

  const targets =
    scope.kind === 'primary'
      ? workspace.repos.map((repo) => ({
          repoId: repo.id,
          repoName: repo.name,
          path: repo.path,
          target: { workspaceId: workspace.id, repoId: repo.id },
          overrideKey: repo.id,
          recordedBase: repo.baseBranch
        }))
      : task!.worktrees
          .filter((worktree) => worktree.setupState === 'ready')
          .map((worktree) => {
            const repo = workspace.repos.find((candidate) => candidate.id === worktree.repoId)
            return {
              repoId: worktree.repoId,
              repoName: repo?.name ?? worktree.repoId,
              path: worktree.path,
              target: {
                workspaceId: workspace.id,
                repoId: worktree.repoId,
                worktreeId: worktree.id
              },
              overrideKey: worktree.id,
              recordedBase: worktree.baseRef ?? repo?.baseBranch ?? 'main'
            }
          })

  const settled = await Promise.allSettled(
    targets.map(async (entry) => {
      const base = baseOverrides?.[entry.overrideKey] ?? entry.recordedBase
      if (baseOverrides?.[entry.overrideKey]) {
        const check = await runGit(entry.path, ['rev-parse', '--verify', `${base}^{commit}`], {
          allowFail: true
        })
        if (check.code !== 0) throw new Error(`Unknown ref '${base}' in ${entry.repoName}`)
      }
      return {
        repoId: entry.repoId,
        repoName: entry.repoName,
        target: entry.target,
        overrideKey: entry.overrideKey,
        recordedBase: entry.recordedBase,
        files: await listChangedFiles(entry.path, base)
      }
    })
  )
  return settled.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []))
}
