import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { runGit } from './exec'

/**
 * Per-worktree change listing and file contents for the review surface.
 * The diff scope is "everything this task changed": committed work on the
 * task branch AND uncommitted working-tree changes, measured against the
 * merge-base with the repo's base ref. Untracked files count as additions.
 * Output stays grouped per worktree — the grouped structure IS the API.
 */

export interface DiffFileEntry {
  path: string
  status: 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked'
  additions: number
  deletions: number
}

async function mergeBase(worktreePath: string, baseRef: string): Promise<string> {
  const res = await runGit(worktreePath, ['merge-base', baseRef, 'HEAD'], { allowFail: true })
  // detached/odd states fall back to comparing against the base ref itself
  return res.code === 0 ? res.stdout.trim() : baseRef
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

  const statusByPath = new Map<string, DiffFileEntry['status']>()
  const nameStatusParts = nameStatus.stdout.split('\0').filter(Boolean)
  for (let i = 0; i < nameStatusParts.length; i += 2) {
    const code = nameStatusParts[i]
    const path = nameStatusParts[i + 1]
    if (!path) break
    if (code.startsWith('R') || code.startsWith('C')) {
      // rename/copy entries carry two paths; the new one follows
      const newPath = nameStatusParts[i + 2]
      if (newPath) statusByPath.set(newPath, 'renamed')
      i += 1
    } else {
      statusByPath.set(
        path,
        code === 'A' ? 'added' : code === 'D' ? 'deleted' : 'modified'
      )
    }
  }

  const entries: DiffFileEntry[] = []
  for (const line of numstat.stdout.split('\0').filter(Boolean)) {
    const [additions, deletions, path] = line.split('\t')
    if (path === undefined) continue
    entries.push({
      path,
      status: statusByPath.get(path) ?? 'modified',
      additions: additions === '-' ? 0 : Number(additions),
      deletions: deletions === '-' ? 0 : Number(deletions)
    })
  }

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

export interface FileVersions {
  before: string
  after: string
  binary: boolean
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
