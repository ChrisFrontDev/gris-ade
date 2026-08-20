import { appendFile, readFile, realpath } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'
import type { TaskRecord, WorkspaceRoot, WorktreesRootStatus } from '@shared/types'
import { runGit } from '../git/exec'
import { validateWorktreesRootPath } from '../workspace/worktreeLocation'

/**
 * The PRD's effective-root rule: when the root repo is in scope for a task,
 * its task worktree becomes the root for root-file edits and orchestration
 * commands; otherwise the original WorkspaceRoot checkout is.
 *
 * A worktree root inside the workspace must be excluded from the root repo's
 * version control before creation. External roots need no ignore mutation.
 */

export function computeEffectiveRoot(workspace: WorkspaceRoot, task: TaskRecord): string {
  const rootRepoId = workspace.rootRepoId
  if (!rootRepoId) return workspace.path
  if (task.repoScopes[rootRepoId] !== 'in-scope') return workspace.path
  const rootWorktree = task.worktrees.find(
    (wt) => wt.repoId === rootRepoId && wt.setupState === 'ready'
  )
  return rootWorktree?.path ?? workspace.path
}

function lexicalLocation(workspace: WorkspaceRoot): 'external' | 'workspace' {
  const rel = relative(resolve(workspace.path), resolve(workspace.worktreesRootPath))
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) ? 'workspace' : 'external'
}

async function relativeToWorkspace(workspace: WorkspaceRoot, path: string): Promise<string> {
  const workspacePath = await realpath(workspace.path).catch(() => resolve(workspace.path))
  return relative(workspacePath, path)
}

export async function getWorktreesRootStatus(
  workspace: WorkspaceRoot
): Promise<WorktreesRootStatus> {
  let validated
  try {
    validated = await validateWorktreesRootPath(workspace, workspace.worktreesRootPath)
  } catch (error) {
    return {
      rootPath: workspace.worktreesRootPath,
      location: lexicalLocation(workspace),
      requiresExclusion: false,
      excluded: false,
      ready: false,
      error: error instanceof Error ? error.message : String(error)
    }
  }

  const requiresExclusion = validated.location === 'workspace' && (await isRepo(workspace.path))
  let excluded = !requiresExclusion
  if (requiresExclusion) {
    const rel = (await relativeToWorkspace(workspace, validated.rootPath)).replace(/\/$/, '')
    const result = await runGit(workspace.path, ['check-ignore', '-q', `${rel}/`], {
      allowFail: true
    })
    excluded = result.code === 0
  }
  return {
    rootPath: validated.rootPath,
    location: validated.location,
    requiresExclusion,
    excluded,
    ready: excluded
  }
}

export async function assertWorktreesRootReady(workspace: WorkspaceRoot): Promise<void> {
  const status = await getWorktreesRootStatus(workspace)
  if (status.error) throw new Error(status.error)
  if (!status.ready) {
    const rel = await relativeToWorkspace(workspace, status.rootPath)
    throw new Error(
      `'${rel}/' is not excluded from the root repo's version control. ` +
        'Exclude it first (gitignore or .git/info/exclude).'
    )
  }
}

export async function excludeWorktreesRoot(
  workspace: WorkspaceRoot,
  mode: 'gitignore' | 'exclude'
): Promise<void> {
  const status = await getWorktreesRootStatus(workspace)
  if (status.error) throw new Error(status.error)
  if (!status.requiresExclusion) return
  const rel = await relativeToWorkspace(workspace, status.rootPath)
  const line = `${rel.replace(/\/$/, '')}/\n`
  const target =
    mode === 'gitignore'
      ? join(workspace.path, '.gitignore')
      : join(await gitDir(workspace.path), 'info', 'exclude')

  const existing = await readFile(target, 'utf8').catch(() => '')
  if (!existing.split('\n').includes(line.trim())) {
    const prefix = existing.length > 0 && !existing.endsWith('\n') ? '\n' : ''
    await appendFile(target, prefix + line)
  }
}

async function isRepo(dir: string): Promise<boolean> {
  const res = await runGit(dir, ['rev-parse', '--is-inside-work-tree'], { allowFail: true })
  return res.code === 0
}

async function gitDir(dir: string): Promise<string> {
  const res = await runGit(dir, ['rev-parse', '--path-format=absolute', '--git-dir'])
  return res.stdout.trim()
}
