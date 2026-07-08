import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { DiffFileEntry, FileVersions } from '@shared/types'
import { runGit } from './exec'

/**
 * Per-worktree change listing and file contents for the review surface.
 * The diff scope is "everything this task changed": committed work on the
 * task branch AND uncommitted working-tree changes, measured against the
 * merge-base with the repo's base ref. Untracked files count as additions.
 * Output stays grouped per worktree — the grouped structure IS the API.
 */

export type { DiffFileEntry, FileVersions }

async function mergeBase(worktreePath: string, baseRef: string): Promise<string> {
  const res = await runGit(worktreePath, ['merge-base', baseRef, 'HEAD'], { allowFail: true })
  // detached/odd states fall back to comparing against the base ref itself
  return res.code === 0 ? res.stdout.trim() : baseRef
}

/** Parse `--name-status -z` output into path → status (rename-aware). */
export function parseNameStatusZ(stdout: string): Map<string, DiffFileEntry['status']> {
  const statusByPath = new Map<string, DiffFileEntry['status']>()
  const parts = stdout.split('\0').filter(Boolean)
  for (let i = 0; i < parts.length; i += 2) {
    const code = parts[i]
    const path = parts[i + 1]
    if (!path) break
    if (code.startsWith('R') || code.startsWith('C')) {
      // rename/copy entries carry two paths; the new one follows
      const newPath = parts[i + 2]
      if (newPath) statusByPath.set(newPath, 'renamed')
      i += 1
    } else {
      statusByPath.set(path, code === 'A' ? 'added' : code === 'D' ? 'deleted' : 'modified')
    }
  }
  return statusByPath
}

/** Merge `--numstat -z` output with a name-status map into DiffFileEntry[].
 *  Rename records in -z numstat are "add\tdel\t\0old\0new\0". */
export function mergeNumstatNameStatus(
  numstatOut: string,
  statusByPath: Map<string, DiffFileEntry['status']>
): DiffFileEntry[] {
  const entries: DiffFileEntry[] = []
  const parts = numstatOut.split('\0')
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]
    if (!part) continue
    const [additions, deletions, path] = part.split('\t')
    if (additions === undefined || deletions === undefined || path === undefined) continue
    const resolvedPath = path === '' ? parts[i + 2] : path
    if (path === '') i += 2
    if (!resolvedPath) continue
    entries.push({
      path: resolvedPath,
      status: statusByPath.get(resolvedPath) ?? 'modified',
      additions: additions === '-' ? 0 : Number(additions),
      deletions: deletions === '-' ? 0 : Number(deletions)
    })
  }
  return entries
}

export async function listChangedFiles(
  worktreePath: string,
  baseRef: string
): Promise<DiffFileEntry[]> {
  const base = await mergeBase(worktreePath, baseRef)

  const [numstat, nameStatus, untracked] = await Promise.all([
    runGit(worktreePath, ['diff', '--numstat', '-z', base]),
    runGit(worktreePath, ['diff', '--name-status', '-z', base]),
    runGit(worktreePath, ['ls-files', '--others', '--exclude-standard', '-z'])
  ])

  const entries = mergeNumstatNameStatus(numstat.stdout, parseNameStatusZ(nameStatus.stdout))

  for (const path of untracked.stdout.split('\0').filter(Boolean)) {
    const contents = await readFile(join(worktreePath, path), 'utf8').catch(() => '')
    entries.push({
      path,
      status: 'untracked',
      additions: contents.length === 0 ? 0 : contents.split('\n').length,
      deletions: 0
    })
  }

  return entries.sort((a, b) => a.path.localeCompare(b.path))
}

export async function fileVersions(
  worktreePath: string,
  baseRef: string,
  path: string
): Promise<FileVersions> {
  const base = await mergeBase(worktreePath, baseRef)
  const show = await runGit(worktreePath, ['show', `${base}:${path}`], { allowFail: true })
  const before = show.code === 0 ? show.stdout : ''
  const after = await readFile(join(worktreePath, path), 'utf8').catch(() => '')
  const binary = before.includes('\0') || after.includes('\0')
  return binary ? { before: '', after: '', binary } : { before, after, binary }
}

/**
 * Working-copy diff preview for the git panel's changes list:
 * HEAD vs working tree (default) or HEAD vs index (staged=true).
 * Untracked/unborn-HEAD cases degrade to an empty "before".
 */
export async function fileDiffVersions(
  dir: string,
  path: string,
  staged: boolean
): Promise<FileVersions> {
  const show = await runGit(dir, ['show', `HEAD:${path}`], { allowFail: true })
  const before = show.code === 0 ? show.stdout : ''
  let after: string
  if (staged) {
    // ":path" reads the index (stage 0) version
    const idx = await runGit(dir, ['show', `:${path}`], { allowFail: true })
    after = idx.code === 0 ? idx.stdout : ''
  } else {
    after = await readFile(join(dir, path), 'utf8').catch(() => '')
  }
  const binary = before.includes('\0') || after.includes('\0')
  return binary ? { before: '', after: '', binary } : { before, after, binary }
}
