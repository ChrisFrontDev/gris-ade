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

/**
 * Nearest known git root DIRECTORY containing absPath: a task worktree, a
 * registered repo's primary checkout, or a detected repo — deepest wins.
 * Unlike resolveOwner this keeps the matched base itself, which ignore
 * checks need: a task worktree's rules must be evaluated in the worktree,
 * not in the repo's primary checkout (where the path would read as
 * worktrees/... and hit the root .gitignore).
 */
export function nearestGitDir(absPath: string, workspace: WorkspaceRoot): string | undefined {
  let best: string | undefined
  const consider = (base: string): void => {
    if (!contains(base, absPath)) return
    if (!best || base.length > best.length) best = base
  }
  for (const repo of workspace.repos) consider(repo.path)
  for (const task of workspace.tasks) {
    for (const worktree of task.worktrees) consider(worktree.path)
  }
  for (const detected of workspace.detectedUnregistered) consider(detected.path)
  return best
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
