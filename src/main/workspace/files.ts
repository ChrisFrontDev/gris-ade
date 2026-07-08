import { readdir, stat } from 'node:fs/promises'
import { join, relative } from 'node:path'
import type { WorkspaceRoot } from '@shared/types'
import { runGit } from '../git/exec'
import { resolveOwner } from './ownership'

/**
 * Lazy directory listing for the file panel. Each entry carries the two
 * facts the UI encodes visually: is it gitignored (dimmed, Orca-style),
 * and which repo owns it (per-repo hue). Ignore checks are batched
 * through one `git check-ignore --stdin -z` call per listing.
 */

export interface FsEntry {
  name: string
  path: string
  kind: 'dir' | 'file'
  ignored: boolean
  /** registered repo owning this path, when inside one */
  ownerRepoId?: string
  /** true when the entry is itself a git repo root (registered or detected) */
  isRepoRoot: boolean
}

export async function listDir(workspace: WorkspaceRoot, dirPath: string): Promise<FsEntry[]> {
  const dirents = await readdir(dirPath, { withFileTypes: true })

  const repoRoots = new Set([
    ...workspace.repos.map((r) => r.path),
    ...workspace.detectedUnregistered.map((d) => d.path)
  ])

  const entries: FsEntry[] = dirents
    .filter((d) => d.name !== '.git')
    .map((d) => {
      const path = join(dirPath, d.name)
      const owner = resolveOwner(path, workspace)
      return {
        name: d.name,
        path,
        kind: d.isDirectory() ? ('dir' as const) : ('file' as const),
        ignored: false,
        ownerRepoId: owner.kind === 'registered' ? owner.repoId : undefined,
        isRepoRoot: repoRoots.has(path)
      }
    })

  await markIgnored(workspace, dirPath, entries)

  return entries.sort((a, b) =>
    a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'dir' ? -1 : 1
  )
}

async function markIgnored(
  workspace: WorkspaceRoot,
  dirPath: string,
  entries: FsEntry[]
): Promise<void> {
  // ignore rules come from the repo that owns the directory being listed
  // (nearest git root), falling back to the workspace root repo
  const owner = resolveOwner(dirPath, workspace)
  const repoPath =
    owner.kind === 'registered'
      ? (workspace.repos.find((r) => r.id === owner.repoId)?.path ?? workspace.path)
      : owner.kind === 'unregistered-protected'
        ? owner.repoPath
        : workspace.path

  const isRepo = await stat(join(repoPath, '.git')).then(
    () => true,
    () => false
  )
  if (!isRepo) return

  const relPaths = entries.map((e) => relative(repoPath, e.path))
  const res = await runGit(repoPath, ['check-ignore', '-z', '--stdin'], {
    allowFail: true, // exits 1 when nothing is ignored
    stdin: relPaths.join('\0')
  })
  if (res.code > 1) return

  const ignored = new Set(res.stdout.split('\0').filter(Boolean))
  for (let i = 0; i < entries.length; i++) {
    if (ignored.has(relPaths[i])) entries[i].ignored = true
  }
}
