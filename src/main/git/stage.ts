import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { runGit, withRepoLock } from './exec'

/**
 * File-level staging, discard and commit. Paths are always passed after
 * `--` so a filename can never be parsed as a flag or ref. Commit runs
 * under the per-repo lock: the index is per-worktree, but the commit
 * itself writes refs in the shared .git directory.
 */

async function hasHead(dir: string): Promise<boolean> {
  const res = await runGit(dir, ['rev-parse', '--verify', '--quiet', 'HEAD'], { allowFail: true })
  return res.code === 0
}

export async function stagePaths(dir: string, paths: string[]): Promise<void> {
  if (paths.length === 0) return
  await runGit(dir, ['add', '--', ...paths])
}

export async function unstagePaths(dir: string, paths: string[]): Promise<void> {
  if (paths.length === 0) return
  if (await hasHead(dir)) {
    await runGit(dir, ['restore', '--staged', '--', ...paths])
  } else {
    // unborn HEAD: nothing to restore from — drop the paths from the index
    await runGit(dir, ['rm', '--cached', '-r', '--', ...paths])
  }
}

/** ls-tree/ls-files list individual FILES, but git status collapses an
 *  all-untracked directory into one "dir/" entry — so coverage means an
 *  exact file match, or (for a "dir/" path) any listed file under it. */
function covered(files: Set<string>, path: string): boolean {
  if (files.has(path)) return true
  if (!path.endsWith('/')) return false
  for (const f of files) if (f.startsWith(path)) return true
  return false
}

/**
 * Destructively throw away changes: paths known to HEAD are restored
 * (index + worktree); paths only in the index (newly added) are unstaged
 * and deleted; untracked paths are deleted. The caller owns confirmation.
 */
export async function discardPaths(dir: string, paths: string[]): Promise<void> {
  if (paths.length === 0) return
  const headRes = await runGit(dir, ['ls-tree', '-r', '--name-only', '-z', 'HEAD', '--', ...paths], {
    allowFail: true // unborn HEAD → nothing is in HEAD
  })
  const inHead = new Set(headRes.code === 0 ? headRes.stdout.split('\0').filter(Boolean) : [])
  const indexRes = await runGit(dir, ['ls-files', '-z', '--', ...paths])
  const inIndex = new Set(indexRes.stdout.split('\0').filter(Boolean))

  const restore = paths.filter((p) => covered(inHead, p))
  const added = paths.filter((p) => !covered(inHead, p) && covered(inIndex, p))
  const untracked = paths.filter((p) => !covered(inHead, p) && !covered(inIndex, p))

  if (restore.length > 0) {
    await runGit(dir, ['restore', '--source=HEAD', '--staged', '--worktree', '--', ...restore])
  }
  if (added.length > 0) {
    await runGit(dir, ['rm', '-f', '--cached', '-r', '--', ...added])
  }
  for (const path of [...added, ...untracked]) {
    // recursive: with the coverage check above, anything reaching this loop
    // contains nothing tracked — deleting a collapsed "dir/" entry is safe
    await rm(join(dir, path), { recursive: true, force: true })
  }
}

export async function commit(
  dir: string,
  message: string,
  opts: { amend?: boolean } = {}
): Promise<{ sha: string }> {
  if (message.trim() === '') throw new Error('Commit message is empty')
  return withRepoLock(dir, async () => {
    if (!opts.amend) {
      const staged = await runGit(dir, ['diff', '--cached', '--name-only'])
      if (staged.stdout.trim() === '') throw new Error('Nothing staged to commit')
    }
    const args = ['commit', '-m', message]
    if (opts.amend) args.push('--amend')
    await runGit(dir, args)
    const head = await runGit(dir, ['rev-parse', 'HEAD'])
    return { sha: head.stdout.trim() }
  })
}
