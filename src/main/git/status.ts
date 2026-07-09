import type { RepoGitStatus } from '@shared/types'
import { runGit } from './exec'

/**
 * Per-repo git state from `git status --porcelain=v2 --branch`.
 * v2 is the only status format with a stability guarantee plus explicit
 * branch/detached headers, so we parse it instead of the human output.
 */

export function parsePorcelainV2(repoId: string, output: string): RepoGitStatus {
  let branch: string | null = null
  let detached = false
  let headSha = ''
  let upstream: string | null = null
  let hasUpstream = false
  let ahead = 0
  let behind = 0
  const staged: string[] = []
  const unstaged: string[] = []
  const untracked: string[] = []
  const conflicted: string[] = []

  for (const line of output.split('\n')) {
    if (line === '') continue
    if (line.startsWith('# branch.oid ')) {
      const oid = line.slice('# branch.oid '.length)
      headSha = oid === '(initial)' ? '' : oid
    } else if (line.startsWith('# branch.head ')) {
      const head = line.slice('# branch.head '.length)
      if (head === '(detached)') {
        detached = true
        branch = null
      } else {
        branch = head
      }
    } else if (line.startsWith('# branch.upstream ')) {
      upstream = line.slice('# branch.upstream '.length)
      hasUpstream = true
    } else if (line.startsWith('# branch.ab ')) {
      // "# branch.ab +A -B"
      const match = /^# branch\.ab \+(\d+) -(\d+)$/.exec(line)
      if (match) {
        ahead = Number(match[1])
        behind = Number(match[2])
      }
    } else if (line.startsWith('1 ') || line.startsWith('2 ')) {
      // ordinary or rename/copy entry: "<1|2> <XY> <sub> ... <path>[\t<origPath>]"
      const xy = line.slice(2, 4)
      const rest = line.startsWith('2 ')
        ? line.split(' ').slice(9).join(' ')
        : line.split(' ').slice(8).join(' ')
      const path = rest.split('\t')[0]
      if (xy[0] !== '.') staged.push(path)
      if (xy[1] !== '.') unstaged.push(path)
    } else if (line.startsWith('u ')) {
      // unmerged: conflicted, and still unstaged work for existing consumers
      const path = line.split(' ').slice(10).join(' ')
      conflicted.push(path)
      unstaged.push(path)
    } else if (line.startsWith('? ')) {
      untracked.push(line.slice(2))
    }
  }

  return {
    repoId,
    branch,
    detached,
    headSha,
    dirty: staged.length > 0 || unstaged.length > 0 || untracked.length > 0,
    staged,
    unstaged,
    untracked,
    upstream,
    hasUpstream,
    ahead,
    behind,
    conflicted
  }
}

export async function getRepoStatus(repoId: string, repoDir: string): Promise<RepoGitStatus> {
  // --untracked-files=all: never collapse an all-untracked directory into
  // one "dir/" entry — the panel always shows individual files
  const res = await runGit(repoDir, ['status', '--porcelain=v2', '--branch', '--untracked-files=all'])
  return parsePorcelainV2(repoId, res.stdout)
}
