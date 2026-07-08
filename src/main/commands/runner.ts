import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import type {
  CommandResult,
  CommandTarget,
  ProfileCommandKind,
  TaskRecord,
  WorkspaceRoot
} from '@shared/types'
import { getState, update } from '../store'
import { appendAudit } from './audit'

/**
 * Scoped command execution (PRD requirement 5). cwd resolution is a pure
 * function so the effective-root rule is unit-testable:
 *   workspace-root → task's effective root (root repo's worktree when in
 *                    scope, else the original WorkspaceRoot checkout)
 *   repo           → the repo's ready task worktree when one exists,
 *                    else its primary checkout
 * Output is grouped per target — never concatenated across repos.
 */

export interface ResolvedTarget {
  repoId?: string
  cwd: string
}

export function resolveTargets(
  workspace: WorkspaceRoot,
  target: CommandTarget,
  task: TaskRecord | undefined
): ResolvedTarget[] {
  const repoCwd = (repoId: string): string => {
    const worktree = task?.worktrees.find((wt) => wt.repoId === repoId && wt.setupState === 'ready')
    if (worktree) return worktree.path
    const repo = workspace.repos.find((r) => r.id === repoId)
    if (!repo) throw new Error(`Unknown repo: ${repoId}`)
    return repo.path
  }

  switch (target.kind) {
    case 'workspace-root':
      return [{ cwd: task?.effectiveRootPath ?? workspace.path }]
    case 'repo':
      return [{ repoId: target.repoId, cwd: repoCwd(target.repoId) }]
    case 'selected':
      return target.repoIds.map((repoId) => ({ repoId, cwd: repoCwd(repoId) }))
    case 'all':
      return workspace.repos.map((repo) => ({ repoId: repo.id, cwd: repoCwd(repo.id) }))
  }
}

export async function runScoped(
  workspaceId: string,
  target: CommandTarget,
  command: string | undefined,
  kind: ProfileCommandKind | 'adhoc',
  taskId?: string
): Promise<CommandResult[]> {
  const workspace = getState().workspaces.find((w) => w.id === workspaceId)
  if (!workspace) throw new Error(`Unknown workspace: ${workspaceId}`)
  const task =
    (taskId ? workspace.tasks.find((t) => t.id === taskId) : undefined) ??
    [...workspace.tasks].reverse().find((t) => t.status === 'active')

  const resolved = resolveTargets(workspace, target, task)

  const runId = randomUUID()
  update((draft) => {
    draft.lastCommandRun = {
      id: runId,
      label: command ?? kind,
      startedAt: new Date().toISOString(),
      finished: false,
      results: []
    }
  })

  const settled = await Promise.allSettled(
    resolved.map(async (entry): Promise<CommandResult> => {
      const repo = entry.repoId ? workspace.repos.find((r) => r.id === entry.repoId) : undefined
      const effectiveCommand =
        command ?? (kind !== 'adhoc' ? repo?.commandProfile.commands[kind] : undefined)
      if (!effectiveCommand) {
        return {
          target,
          repoId: entry.repoId,
          cwd: entry.cwd,
          command: `(no ${kind} command in profile)`,
          exitCode: null,
          stdout: '',
          stderr: '',
          durationMs: 0
        }
      }
      const result = await runShell(effectiveCommand, entry.cwd, repo?.commandProfile.env ?? {})
      await appendAudit({
        ts: new Date().toISOString(),
        source: 'runner',
        taskId: task?.id,
        repoId: entry.repoId,
        cwd: entry.cwd,
        command: effectiveCommand,
        exitCode: result.exitCode ?? undefined
      })
      return { target, repoId: entry.repoId, cwd: entry.cwd, command: effectiveCommand, ...result }
    })
  )

  const results = settled.map((s, i) =>
    s.status === 'fulfilled'
      ? s.value
      : ({
          target,
          repoId: resolved[i].repoId,
          cwd: resolved[i].cwd,
          command: command ?? kind,
          exitCode: null,
          stdout: '',
          stderr: String(s.reason),
          durationMs: 0
        } satisfies CommandResult)
  )

  update((draft) => {
    if (draft.lastCommandRun?.id === runId) {
      draft.lastCommandRun.results = results
      draft.lastCommandRun.finished = true
    }
    if (kind === 'test') {
      for (const result of results) {
        if (result.repoId && result.exitCode !== null) {
          draft.testStatus[result.repoId] = result.exitCode === 0 ? 'passed' : 'failed'
        }
      }
    }
  })

  return results
}

export function runShell(
  command: string,
  cwd: string,
  env: Record<string, string>
): Promise<Pick<CommandResult, 'exitCode' | 'stdout' | 'stderr' | 'durationMs'>> {
  const shell = process.env.SHELL ?? '/bin/zsh'
  const started = Date.now()
  return new Promise((resolve) => {
    execFile(
      shell,
      ['-lc', command],
      { cwd, env: { ...process.env, ...env }, maxBuffer: 32 * 1024 * 1024, timeout: 10 * 60 * 1000 },
      (error, stdout, stderr) => {
        const exitCode = error
          ? typeof (error as { code?: unknown }).code === 'number'
            ? ((error as { code: number }).code ?? 1)
            : 1
          : 0
        resolve({ exitCode, stdout, stderr, durationMs: Date.now() - started })
      }
    )
  })
}
