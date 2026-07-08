import { sep } from 'node:path'
import type { WorkspaceRoot } from '@shared/types'

/**
 * File→repo attribution: the single function behind "that file belongs to
 * debt-tracker-monu, not the workspace root". Nearest (deepest) known git
 * root wins; detected-but-unregistered repos are protected boundaries.
 * Pure over workspace state so it is trivially unit-testable, and the
 * agent instruction generator serializes exactly the same data.
 */

export type Owner =
  | { kind: 'registered'; repoId: string }
  | { kind: 'unregistered-protected'; repoPath: string }
  | { kind: 'workspace-root' }
  | { kind: 'outside' }

function contains(base: string, path: string): boolean {
  const b = base.endsWith(sep) ? base.slice(0, -1) : base
  return path === b || path.startsWith(b + sep)
}

export function resolveOwner(absPath: string, workspace: WorkspaceRoot): Owner {
  let best: { depth: number; owner: Owner } | null = null

  const consider = (base: string, owner: Owner): void => {
    if (!contains(base, absPath)) return
    const depth = base.length
    if (!best || depth > best.depth) best = { depth, owner }
  }

  for (const repo of workspace.repos) {
    consider(repo.path, { kind: 'registered', repoId: repo.id })
  }
  // task worktrees attribute to the repo they were created for
  for (const task of workspace.tasks) {
    for (const worktree of task.worktrees) {
      consider(worktree.path, { kind: 'registered', repoId: worktree.repoId })
    }
  }
  for (const detectedRepo of workspace.detectedUnregistered) {
    consider(detectedRepo.path, { kind: 'unregistered-protected', repoPath: detectedRepo.path })
  }

  if (best) {
    // the root repo spans the whole workspace; any deeper match beats it,
    // which the depth comparison already guarantees
    return (best as { owner: Owner }).owner
  }
  if (contains(workspace.path, absPath)) return { kind: 'workspace-root' }
  return { kind: 'outside' }
}
