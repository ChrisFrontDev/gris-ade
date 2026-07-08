import type { DiffFileEntry, FileVersions, GitCommitEntry } from '@shared/types'
import { runGit } from './exec'
import { mergeNumstatNameStatus, parseNameStatusZ } from './diff'

/**
 * Commit history for the git panel. Records are NUL-delimited fields with a
 * \x01 record terminator — subjects can contain anything except control
 * chars, so both separators are collision-safe. An unborn HEAD (fresh repo)
 * yields an empty history rather than an error.
 */

export async function listCommits(
  dir: string,
  opts: { limit: number; skip: number; ref?: string }
): Promise<GitCommitEntry[]> {
  const res = await runGit(
    dir,
    [
      'log',
      opts.ref ?? 'HEAD',
      `--max-count=${opts.limit}`,
      `--skip=${opts.skip}`,
      '--format=%H%x00%h%x00%P%x00%an%x00%aI%x00%s%x01'
    ],
    { allowFail: true }
  )
  if (res.code !== 0) return []

  const commits: GitCommitEntry[] = []
  for (const record of res.stdout.split('\x01')) {
    const trimmed = record.replace(/^\n/, '')
    if (trimmed === '') continue
    const [sha, shortSha, parents, author, date, subject] = trimmed.split('\0')
    if (!sha || !shortSha) continue
    commits.push({
      sha,
      shortSha,
      parents: parents ? parents.split(' ').filter(Boolean) : [],
      author: author ?? '',
      date: date ?? '',
      subject: subject ?? ''
    })
  }
  return commits
}

/** Files changed by one commit (root commits diff against the empty tree). */
export async function commitFiles(dir: string, sha: string): Promise<DiffFileEntry[]> {
  const [numstat, nameStatus] = await Promise.all([
    runGit(dir, ['diff-tree', '--no-commit-id', '-r', '--root', '--numstat', '-z', sha]),
    runGit(dir, ['diff-tree', '--no-commit-id', '-r', '--root', '--name-status', '-z', sha])
  ])
  return mergeNumstatNameStatus(numstat.stdout, parseNameStatusZ(nameStatus.stdout)).sort(
    (a, b) => a.path.localeCompare(b.path)
  )
}

/** Before/after of one file in one commit; root commits have an empty before. */
export async function commitFileVersions(
  dir: string,
  sha: string,
  path: string
): Promise<FileVersions> {
  const [beforeRes, afterRes] = await Promise.all([
    runGit(dir, ['show', `${sha}^:${path}`], { allowFail: true }),
    runGit(dir, ['show', `${sha}:${path}`], { allowFail: true })
  ])
  const before = beforeRes.code === 0 ? beforeRes.stdout : ''
  const after = afterRes.code === 0 ? afterRes.stdout : ''
  const binary = before.includes('\0') || after.includes('\0')
  return binary ? { before: '', after: '', binary } : { before, after, binary }
}
