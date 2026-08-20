import { constants } from 'node:fs'
import { access, realpath, stat } from 'node:fs/promises'
import { basename, dirname, join, parse, relative, resolve, sep } from 'node:path'
import type { WorkspaceRoot } from '@shared/types'
import { runGit } from '../git/exec'

const LEGACY_WORKTREES_DIR = 'worktrees'

export interface ValidatedWorktreesRoot {
  rootPath: string
  location: 'external' | 'workspace'
}

function contains(base: string, candidate: string): boolean {
  return candidate === base || candidate.startsWith(base.endsWith(sep) ? base : base + sep)
}

async function nearestExistingDirectory(path: string): Promise<{
  path: string
  missing: string[]
}> {
  let cursor = resolve(path)
  const missing: string[] = []

  while (true) {
    try {
      const info = await stat(cursor)
      if (!info.isDirectory()) throw new Error(`Worktree location is not a directory: ${cursor}`)
      return { path: cursor, missing }
    } catch (error) {
      if (error instanceof Error && !('code' in error && error.code === 'ENOENT')) throw error
      const parent = dirname(cursor)
      if (parent === cursor) throw new Error(`No existing parent for worktree location: ${path}`)
      missing.unshift(basename(cursor))
      cursor = parent
    }
  }
}

/** Resolve symlinks in the existing prefix without requiring the target to exist yet. */
async function canonicalFuturePath(path: string): Promise<{
  path: string
  writableAncestor: string
}> {
  const existing = await nearestExistingDirectory(path)
  const canonicalAncestor = await realpath(existing.path)
  return {
    path: join(canonicalAncestor, ...existing.missing),
    writableAncestor: canonicalAncestor
  }
}

async function canonicalExistingPath(path: string): Promise<string> {
  return realpath(path).catch(() => resolve(path))
}

export function recommendedWorktreesRootPath(workspacePath: string): string {
  const root = resolve(workspacePath)
  return join(dirname(root), 'worktrees', basename(root))
}

/** Config values are workspace-relative unless already absolute. */
export function resolveConfiguredWorktreesRootPath(
  workspacePath: string,
  configuredPath?: string
): string {
  return configuredPath
    ? resolve(workspacePath, configuredPath)
    : recommendedWorktreesRootPath(workspacePath)
}

/** Exact legacy location used before worktreesRootPath was persisted. */
export function resolveLegacyWorktreesRootPath(
  workspacePath: string,
  legacyDir?: string
): string {
  return resolve(workspacePath, legacyDir || LEGACY_WORKTREES_DIR)
}

export function taskWorktreeSetPath(workspace: WorkspaceRoot, slug: string): string {
  return join(workspace.worktreesRootPath, slug)
}

/**
 * Worktree roots may be external (preferred) or inside the workspace for
 * compatibility. They must never overlap another registered repository or
 * sit inside a task worktree. Existing task sets under the same configured
 * root are expected and therefore allowed.
 */
export async function validateWorktreesRootPath(
  workspace: WorkspaceRoot,
  candidatePath: string
): Promise<ValidatedWorktreesRoot> {
  const candidate = await canonicalFuturePath(candidatePath)
  if (candidate.path === parse(candidate.path).root) {
    throw new Error('The filesystem root cannot be used as a worktree location.')
  }
  await access(candidate.writableAncestor, constants.W_OK).catch(() => {
    throw new Error(`Worktree location is not writable: ${candidate.writableAncestor}`)
  })

  const workspacePath = await canonicalExistingPath(workspace.path)
  if (contains(candidate.path, workspacePath)) {
    throw new Error('The worktree location cannot equal or contain the workspace root.')
  }
  const location = contains(workspacePath, candidate.path) ? 'workspace' : 'external'

  for (const repo of workspace.repos) {
    const repoPath = await canonicalExistingPath(repo.path)
    if (contains(candidate.path, repoPath)) {
      throw new Error(`The worktree location cannot contain repository '${repo.name}'.`)
    }
    if (contains(repoPath, candidate.path)) {
      const isWorkspaceRootRepo = repo.id === workspace.rootRepoId && repoPath === workspacePath
      if (!isWorkspaceRootRepo) {
        throw new Error(`The worktree location cannot be inside repository '${repo.name}'.`)
      }
    }
  }

  for (const task of workspace.tasks) {
    const expectedTaskPath = task.worktreeSetPath ?? join(workspace.worktreesRootPath, task.slug)
    const canonicalTaskPath = await canonicalExistingPath(expectedTaskPath)
    for (const worktree of task.worktrees) {
      const worktreePath = await canonicalExistingPath(worktree.path)
      if (contains(worktreePath, candidate.path)) {
        throw new Error('The worktree location cannot be inside an existing task worktree.')
      }
      if (contains(candidate.path, worktreePath)) {
        const rel = relative(candidate.path, canonicalTaskPath)
        const isRecordedSet = rel !== '' && !rel.startsWith(`..${sep}`) && !rel.includes(sep)
        if (!isRecordedSet) {
          throw new Error('The worktree location cannot contain an unrelated task worktree.')
        }
      }
    }
  }

  const gitTop = await runGit(
    candidate.writableAncestor,
    ['rev-parse', '--path-format=absolute', '--show-toplevel'],
    { allowFail: true }
  )
  if (gitTop.code === 0) {
    const containingRepo = await canonicalExistingPath(gitTop.stdout.trim())
    if (containingRepo !== workspacePath || location !== 'workspace') {
      throw new Error(`The worktree location is inside another Git repository: ${containingRepo}`)
    }
  }

  return { rootPath: candidate.path, location }
}
