import type { GitBranchEntry } from '@shared/types'
import { GitError, runGit, withRepoLock } from './exec'
import { listWorktrees } from './worktrees'

export async function branchExists(repoDir: string, branch: string): Promise<boolean> {
  const res = await runGit(repoDir, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], {
    allowFail: true
  })
  return res.code === 0
}

export async function renameBranch(repoDir: string, from: string, to: string): Promise<void> {
  await runGit(repoDir, ['branch', '-m', from, to])
}

export async function deleteBranch(repoDir: string, branch: string): Promise<void> {
  await runGit(repoDir, ['branch', '-D', branch])
}

export async function isDetachedHead(repoDir: string): Promise<boolean> {
  const res = await runGit(repoDir, ['symbolic-ref', '-q', 'HEAD'], { allowFail: true })
  return res.code !== 0
}

/** Resolve a ref to a commit sha; throws when the ref does not exist. */
export async function resolveRef(repoDir: string, ref: string): Promise<string> {
  const res = await runGit(repoDir, ['rev-parse', '--verify', `${ref}^{commit}`])
  return res.stdout.trim()
}

/**
 * All local branches with tracking info, plus which worktree (if any) has
 * each branch checked out — git allows one checkout per branch, so the UI
 * disables switching to those. %(HEAD) marks the branch of the dir we run
 * in, so isHead is correct per-checkout. includeRemotes appends
 * remote-tracking branches (origin/* etc.), minus the symbolic
 * <remote>/HEAD pointer.
 */
export async function listBranches(
  dir: string,
  opts: { includeRemotes?: boolean } = {}
): Promise<GitBranchEntry[]> {
  const format =
    '%(refname:short)%00%(objectname:short)%00%(upstream:short)%00%(upstream:track)%00%(HEAD)%00%(refname)%00%(symref)'
  const patterns = opts.includeRemotes ? ['refs/heads', 'refs/remotes'] : ['refs/heads']
  const [refs, worktrees] = await Promise.all([
    runGit(dir, ['for-each-ref', ...patterns, `--format=${format}`]),
    listWorktrees(dir)
  ])
  const checkoutByBranch = new Map<string, string>()
  for (const wt of worktrees) {
    if (wt.branch) checkoutByBranch.set(wt.branch, wt.path)
  }

  const entries: GitBranchEntry[] = []
  for (const line of refs.stdout.split('\n')) {
    if (line === '') continue
    const [name, sha, upstream, track, head, refname, symref] = line.split('\0')
    if (!name || !sha) continue
    // <remote>/HEAD is a symbolic pointer, not a pullable branch
    if (symref) continue
    const entry: GitBranchEntry = { name, sha, isHead: head === '*' }
    if (refname?.startsWith('refs/remotes/')) entry.isRemote = true
    if (upstream) entry.upstream = upstream
    // track looks like "[ahead 2, behind 1]", "[gone]" or ""
    const ahead = /ahead (\d+)/.exec(track ?? '')
    const behind = /behind (\d+)/.exec(track ?? '')
    if (ahead) entry.ahead = Number(ahead[1])
    if (behind) entry.behind = Number(behind[1])
    const checkedOutAt = checkoutByBranch.get(name)
    if (checkedOutAt) entry.checkedOutAt = checkedOutAt
    entries.push(entry)
  }
  return entries.sort((a, b) => a.name.localeCompare(b.name))
}

/** Create a branch (from an optional start ref), optionally switching to it. */
export async function createBranch(
  dir: string,
  name: string,
  from: string | undefined,
  checkout: boolean
): Promise<void> {
  await withRepoLock(dir, async () => {
    const start = from ? [from] : []
    if (checkout) await runGit(dir, ['switch', '-c', name, ...start])
    else await runGit(dir, ['branch', name, ...start])
  })
}

/** Switch this checkout to an existing branch. */
export async function checkoutBranch(dir: string, ref: string): Promise<void> {
  try {
    await runGit(dir, ['switch', ref])
  } catch (err) {
    if (err instanceof GitError) {
      // "already checked out at" (older git) / "already used by worktree at" (newer)
      const match = /already (?:checked out|used by worktree) at '([^']+)'/.exec(
        err.result.stderr
      )
      if (match) {
        throw new Error(
          `Branch '${ref}' is checked out in another worktree (${match[1]}). ` +
            'Git allows one checkout per branch.'
        )
      }
    }
    throw err
  }
}
