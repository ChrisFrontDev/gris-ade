import { runGit, withRepoLock } from './exec'

/**
 * File-level staging and commit. Paths are always passed after `--` so a
 * filename can never be parsed as a flag or ref. Commit runs under the
 * per-repo lock: the index is per-worktree, but the commit itself writes
 * refs in the shared .git directory.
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
