import { appendFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { TaskRecord, WorkspaceRoot } from '@shared/types'
import { runGit } from '../git/exec'

/**
 * The PRD's effective-root rule: when the root repo is in scope for a task,
 * its task worktree becomes the root for root-file edits and orchestration
 * commands; otherwise the original WorkspaceRoot checkout is.
 *
 * The worktrees_dir must be excluded from the root repo's version control
 * before any worktree is created inside it — verified here, with one-click
 * fixes for .gitignore (shared) or .git/info/exclude (local).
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

/** true when the workspace root is not a repo, or worktreesDir is properly excluded */
export async function isWorktreesDirExcluded(workspace: WorkspaceRoot): Promise<boolean> {
  if (!workspace.rootRepoId && !(await isRepo(workspace.path))) return true
  // trailing slash so directory-only patterns (worktrees/) match even
  // before the directory exists on disk
  const res = await runGit(
    workspace.path,
    ['check-ignore', '-q', `${workspace.worktreesDir.replace(/\/$/, '')}/`],
    { allowFail: true }
  )
  return res.code === 0
}

export async function excludeWorktreesDir(
  workspace: WorkspaceRoot,
  mode: 'gitignore' | 'exclude'
): Promise<void> {
  const line = `${workspace.worktreesDir.replace(/\/$/, '')}/\n`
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
