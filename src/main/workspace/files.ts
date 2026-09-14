import { constants } from 'node:fs'
import {
  cp,
  lstat,
  mkdir,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  writeFile
} from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, sep } from 'node:path'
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

export async function writeFileFromEditor(
  workspaces: WorkspaceRoot[],
  path: string,
  content: string
): Promise<void> {
  const parent = await authorizeParent(workspaces, dirname(path))
  const candidate = join(parent, basename(path))
  let target: string
  try {
    target = await realpath(candidate)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    // A missing ordinary file may be recreated by Save. A dangling symlink
    // must not turn that fallback into creation at an unchecked destination.
    const entry = await lstat(candidate).catch((cause: NodeJS.ErrnoException) => {
      if (cause.code === 'ENOENT') return undefined
      throw cause
    })
    if (entry) throw error
    await writeFile(candidate, content, { encoding: 'utf8', flag: 'wx' })
    return
  }
  await authorizeParent(workspaces, dirname(target))
  // Use the authorized canonical target and refuse a final symlink swap.
  await writeFile(target, content, {
    encoding: 'utf8',
    flag: constants.O_WRONLY | constants.O_TRUNC | constants.O_NOFOLLOW
  })
}

function containsPath(root: string, candidate: string): boolean {
  const rel = relative(root, candidate)
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`))
}

function writableRootPaths(workspace: WorkspaceRoot): string[] {
  return [
    workspace.path,
    ...workspace.tasks.flatMap((task) => task.worktrees.map((worktree) => worktree.path))
  ]
}

function protectedRootPaths(workspace: WorkspaceRoot): string[] {
  return [
    workspace.path,
    ...workspace.repos.map((repo) => repo.path),
    ...workspace.detectedUnregistered.map((repo) => repo.path),
    ...workspace.tasks.flatMap((task) => task.worktrees.map((worktree) => worktree.path))
  ]
}

async function authorizeParent(workspaces: WorkspaceRoot[], parentPath: string): Promise<string> {
  const resolvedParent = await realpath(parentPath)
  const writableRoots = workspaces.flatMap(writableRootPaths)
  const allowed = await Promise.all(
    writableRoots.map(async (root) => {
      const resolvedRoot = await realpath(root).catch(() => undefined)
      return resolvedRoot ? containsPath(resolvedRoot, resolvedParent) : false
    })
  ).then((checks) => checks.some(Boolean))

  if (!allowed) {
    throw new Error('Refusing to mutate outside registered workspaces and worktrees')
  }
  return resolvedParent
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
  await authorizeParent(workspaces, parentPath)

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

async function mutableEntry(
  workspace: WorkspaceRoot,
  path: string
): Promise<{ kind: 'file' | 'dir'; parentPath: string; resolvedPath: string }> {
  const parentPath = dirname(path)
  const resolvedParent = await authorizeParent([workspace], parentPath)
  const info = await lstat(path)
  const comparablePath = info.isSymbolicLink() ? join(resolvedParent, basename(path)) : await realpath(path)

  const protectedRoots = await Promise.all(
    protectedRootPaths(workspace).map((root) => realpath(root).catch(() => undefined))
  )
  if (
    protectedRoots.some(
      (protectedRoot) => protectedRoot && containsPath(comparablePath, protectedRoot)
    )
  ) {
    throw new Error(
      'Refusing to copy, rename, or delete a workspace, repository, worktree, or containing folder'
    )
  }

  return { kind: info.isDirectory() ? 'dir' : 'file', parentPath, resolvedPath: comparablePath }
}

/** Rename one entry in place without replacing an existing sibling. */
export async function renameEntry(
  workspace: WorkspaceRoot,
  path: string,
  name: string
): Promise<{ oldPath: string; path: string; kind: 'file' | 'dir' }> {
  validateEntryName(name)
  const entry = await mutableEntry(workspace, path)
  const nextPath = join(entry.parentPath, name)
  if (nextPath === path) return { oldPath: path, path, kind: entry.kind }

  const sourceInfo = await lstat(path)
  const collision = await lstat(nextPath).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined
    throw error
  })
  if (collision && (collision.dev !== sourceInfo.dev || collision.ino !== sourceInfo.ino)) {
    throw new Error(`An entry named “${name}” already exists`)
  }

  await rename(path, nextPath)
  return { oldPath: path, path: nextPath, kind: entry.kind }
}

/** Permanently delete one ordinary file or directory after renderer confirmation. */
export async function deleteEntry(
  workspace: WorkspaceRoot,
  path: string
): Promise<{ path: string; kind: 'file' | 'dir' }> {
  const entry = await mutableEntry(workspace, path)
  await rm(path, { recursive: entry.kind === 'dir', force: false })
  return { path, kind: entry.kind }
}

function copyName(name: string, kind: 'file' | 'dir', sequence: number): string {
  const suffix = sequence === 1 ? ' copy' : ` copy ${sequence}`
  if (kind === 'dir') return `${name}${suffix}`
  const extension = extname(name)
  const stem = extension ? name.slice(0, -extension.length) : name
  return `${stem}${suffix}${extension}`
}

async function availableCopyPath(
  parentPath: string,
  originalName: string,
  kind: 'file' | 'dir'
): Promise<string> {
  const original = join(parentPath, originalName)
  const exists = async (path: string): Promise<boolean> =>
    lstat(path).then(
      () => true,
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return false
        throw error
      }
    )
  if (!(await exists(original))) return original

  for (let sequence = 1; sequence <= 10_000; sequence++) {
    const candidate = join(parentPath, copyName(originalName, kind, sequence))
    if (!(await exists(candidate))) return candidate
  }
  throw new Error(`Unable to find an available copy name for “${originalName}”`)
}

/** Recursively copy one ordinary entry, choosing a non-overwriting destination name. */
export async function copyEntry(
  sourceWorkspace: WorkspaceRoot,
  destinationWorkspace: WorkspaceRoot,
  sourcePath: string,
  parentPath: string
): Promise<{ sourcePath: string; path: string; name: string; kind: 'file' | 'dir' }> {
  const source = await mutableEntry(sourceWorkspace, sourcePath)
  const resolvedDestinationParent = await authorizeParent([destinationWorkspace], parentPath)
  if (source.kind === 'dir' && containsPath(source.resolvedPath, resolvedDestinationParent)) {
    throw new Error('Cannot copy a folder into itself or one of its descendants')
  }

  const path = await availableCopyPath(parentPath, basename(sourcePath), source.kind)
  await cp(sourcePath, path, {
    recursive: source.kind === 'dir',
    force: false,
    errorOnExist: true,
    preserveTimestamps: true,
    verbatimSymlinks: true
  })
  return { sourcePath, path, name: basename(path), kind: source.kind }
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
