import { mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { existsSync, realpathSync } from 'node:fs'
import { runGit, withRepoLock } from './exec'

/**
 * git worktree operations. Creation preflights are separate from execution
 * so the UI can surface collisions as choices before anything mutates.
 * Mutations run under the per-repo lock — `git worktree add` contends on
 * the shared .git directory.
 */

export interface WorktreeListEntry {
  path: string
  head: string
  branch?: string
  detached: boolean
}

export async function listWorktrees(repoDir: string): Promise<WorktreeListEntry[]> {
  const res = await runGit(repoDir, ['worktree', 'list', '--porcelain'])
  const entries: WorktreeListEntry[] = []
  let current: Partial<WorktreeListEntry> = {}
  for (const line of res.stdout.split('\n')) {
    if (line.startsWith('worktree ')) {
      current = { path: line.slice('worktree '.length), detached: false }
    } else if (line.startsWith('HEAD ')) {
      current.head = line.slice('HEAD '.length)
    } else if (line.startsWith('branch ')) {
      current.branch = line.slice('branch '.length).replace('refs/heads/', '')
    } else if (line === 'detached') {
      current.detached = true
    } else if (line === '' && current.path) {
      entries.push(current as WorktreeListEntry)
      current = {}
    }
  }
  if (current.path) entries.push(current as WorktreeListEntry)
  return entries
}

/** Symlink-safe canonical form (macOS /var/folders vs /private/var/folders). */
function canonical(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

/** true when wtPath is already a linked worktree of repoDir */
export async function isWorktreeOf(repoDir: string, wtPath: string): Promise<boolean> {
  if (!existsSync(wtPath)) return false
  const entries = await listWorktrees(repoDir)
  const target = canonical(wtPath)
  return entries.some((e) => canonical(e.path) === target)
}

export function worktreePathExists(wtPath: string): boolean {
  return existsSync(wtPath)
}

/**
 * Create a worktree on a NEW branch from baseRef.
 * Never overwrites: caller must have preflighted path/branch collisions.
 */
export async function addWorktreeNewBranch(
  repoDir: string,
  wtPath: string,
  branch: string,
  baseRef: string
): Promise<void> {
  await withRepoLock(repoDir, async () => {
    await mkdir(dirname(wtPath), { recursive: true })
    await runGit(repoDir, ['worktree', 'add', '-b', branch, wtPath, baseRef])
  })
}

/** Create a worktree checking out an EXISTING branch (user chose to reuse it). */
export async function addWorktreeExistingBranch(
  repoDir: string,
  wtPath: string,
  branch: string
): Promise<void> {
  await withRepoLock(repoDir, async () => {
    await mkdir(dirname(wtPath), { recursive: true })
    await runGit(repoDir, ['worktree', 'add', wtPath, branch])
  })
}

export async function removeWorktree(
  repoDir: string,
  wtPath: string,
  opts: { force?: boolean } = {}
): Promise<void> {
  await withRepoLock(repoDir, async () => {
    const args = ['worktree', 'remove']
    if (opts.force) args.push('--force')
    args.push(wtPath)
    await runGit(repoDir, args)
  })
}

/** Drop stale administrative entries (e.g. after a worktree dir vanished). */
export async function pruneWorktrees(repoDir: string): Promise<void> {
  await withRepoLock(repoDir, () => runGit(repoDir, ['worktree', 'prune']).then(() => undefined))
}
