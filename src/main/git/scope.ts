import type { GitTarget, RepositoryRecord, WorkspaceRoot, WorktreeRecord } from '@shared/types'
import { getState } from '../store'

/**
 * Resolves a GitTarget to the directory git commands run in.
 * A worktreeId (ready worktrees only) wins over the repo's primary checkout,
 * and must belong to the addressed repo — the renderer can never point a
 * git operation at a directory the state doesn't know about.
 */

export interface ResolvedCheckout {
  dir: string
  workspace: WorkspaceRoot
  repo: RepositoryRecord
  worktree?: WorktreeRecord
}

export function resolveCheckout(target: GitTarget): ResolvedCheckout {
  const workspace = getState().workspaces.find((w) => w.id === target.workspaceId)
  if (!workspace) throw new Error(`Unknown workspace: ${target.workspaceId}`)
  const repo = workspace.repos.find((r) => r.id === target.repoId)
  if (!repo) throw new Error(`Unknown repo: ${target.repoId}`)

  if (!target.worktreeId) return { dir: repo.path, workspace, repo }

  for (const task of workspace.tasks) {
    const worktree = task.worktrees.find((wt) => wt.id === target.worktreeId)
    if (!worktree) continue
    if (worktree.repoId !== repo.id) {
      throw new Error(`Worktree ${target.worktreeId} does not belong to repo ${repo.name}`)
    }
    if (worktree.setupState !== 'ready') {
      throw new Error(`Worktree for ${repo.name} is not ready (${worktree.setupState})`)
    }
    return { dir: worktree.path, workspace, repo, worktree }
  }
  throw new Error(`Unknown worktree: ${target.worktreeId}`)
}
