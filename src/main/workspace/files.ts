import { mkdir, readFile, readdir, realpath, stat, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import type { WorkspaceRoot } from '@shared/types'
import { runGit } from '../git/exec'
import { nearestGitDir, resolveOwner } from './ownership'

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
    ...workspace.detectedUnregistered.map((d) => d.path),
    ...workspace.tasks.flatMap((t) => t.worktrees.map((wt) => wt.path))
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

export async function readFileForEditor(path: string): Promise<{ content: string; binary: boolean }> {
  const buffer = await readFile(path)
  const binary = buffer.subarray(0, 8192).includes(0)
  return binary ? { content: '', binary } : { content: buffer.toString('utf8'), binary }
}

function insideWorkspace(workspaces: WorkspaceRoot[], path: string): boolean {
  return workspaces.some((workspace) =>
    [workspace.path, ...workspace.tasks.flatMap((task) => task.worktrees.map((worktree) => worktree.path))]
      .some((root) => path === root || path.startsWith(root + sep))
  )
}

export async function writeFileFromEditor(
  workspaces: WorkspaceRoot[],
  path: string,
  content: string
): Promise<void> {
  if (!insideWorkspace(workspaces, path)) {
    throw new Error('Refusing to write outside registered workspaces and worktrees')
  }
  await writeFile(path, content, 'utf8')
}

function containsPath(root: string, candidate: string): boolean {
  const rel = relative(root, candidate)
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`))
}

function validateEntryName(name: string): void {
  if (
    name === '' ||
    name !== name.trim() ||
    name === '.' ||
    name === '..' ||
    /[\\/\0]/.test(name)
  ) {
    throw new Error('Enter a single file or folder name without path separators')
  }
}

/** Create one empty child without ever overwriting an existing entry. */
export async function createEntry(
  workspaces: WorkspaceRoot[],
  parentPath: string,
  name: string,
  kind: 'file' | 'dir'
): Promise<{ path: string; kind: 'file' | 'dir' }> {
  validateEntryName(name)

  const resolvedParent = await realpath(parentPath)
  const writableRoots = workspaces.flatMap((workspace) => [
    workspace.path,
    ...workspace.tasks.flatMap((task) => task.worktrees.map((worktree) => worktree.path))
  ])
  const insideRegisteredWorkspace = await Promise.all(
    writableRoots.map(async (root) => {
      const resolvedRoot = await realpath(root).catch(() => undefined)
      return resolvedRoot ? containsPath(resolvedRoot, resolvedParent) : false
    })
  ).then((checks) => checks.some(Boolean))

  if (!insideRegisteredWorkspace) {
    throw new Error('Refusing to create outside registered workspaces and worktrees')
  }

  const path = join(parentPath, name)
  try {
    if (kind === 'dir') await mkdir(path)
    else await writeFile(path, '', { encoding: 'utf8', flag: 'wx' })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new Error(`An entry named “${name}” already exists`)
    }
    throw error
  }
  return { path, kind }
}

const SEARCH_SKIP = new Set(['node_modules', '.git', 'dist', 'out', 'build', 'tmp', '.venv', 'venv'])
const SEARCH_MAX_RESULTS = 25
const SEARCH_MAX_DIRS = 4000

export async function searchFiles(
  workspace: WorkspaceRoot,
  query: string
): Promise<Array<{ name: string; path: string; relPath: string }>> {
  const needle = query.toLowerCase()
  const results: Array<{ name: string; path: string; relPath: string }> = []
  const queue: string[] = [workspace.path]
  let visited = 0

  while (queue.length > 0 && results.length < SEARCH_MAX_RESULTS && visited < SEARCH_MAX_DIRS) {
    const dir = queue.shift()!
    visited++
    let dirents
    try {
      dirents = await readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const d of dirents) {
      if (results.length >= SEARCH_MAX_RESULTS) break
      const path = join(dir, d.name)
      if (d.isDirectory()) {
        if (!d.name.startsWith('.') && !SEARCH_SKIP.has(d.name)) queue.push(path)
      } else if (d.name.toLowerCase().includes(needle)) {
        results.push({ name: d.name, path, relPath: relative(workspace.path, path) })
      }
    }
  }
  return results
}

async function markIgnored(
  workspace: WorkspaceRoot,
  dirPath: string,
  entries: FsEntry[]
): Promise<void> {
  // ignore rules come from the nearest git DIRECTORY containing the listing
  // — for a task worktree that is the worktree itself, never the repo's
  // primary checkout (there the path would read as worktrees/... and the
  // root .gitignore would dim everything)
  const repoPath = nearestGitDir(dirPath, workspace) ?? workspace.path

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
