import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import type { AgentScope, CommandResult, WorkspaceRoot } from '@shared/types'
import { runShell } from '../commands/runner'
import { update } from '../store'
import { auditFile, shimDir, shimEnv } from '../terminal/shim'

/**
 * Remote-operation approvals. The shim blocks push/pull/merge/rebase and
 * logs blocked:true; those entries surface here as approval requests. An
 * approved command re-runs ONCE through the same shim with
 * GRIS_ADE_ALLOW_REMOTE=1, so the approval itself is audited
 * (blocked:false) — the acceptance criterion stays checkable from the log.
 */

export interface BlockedOp {
  ts: string
  command: string
  cwd: string
}

function canonical(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

export async function listBlockedOps(
  workspaceId: string,
  scope: AgentScope
): Promise<BlockedOp[]> {
  const context = { workspaceId, scope }
  const raw = await readFile(auditFile(context), 'utf8').catch(() => '')
  const blocked: BlockedOp[] = []
  const approved = new Set<string>()

  for (const line of raw.split('\n')) {
    if (!line) continue
    let entry: { ts?: string; command?: string; cwd?: string; blocked?: boolean; source?: string }
    try {
      entry = JSON.parse(line)
    } catch {
      continue
    }
    if (entry.source !== 'shim' || !entry.command || !entry.cwd || !entry.ts) continue
    const key = `${entry.cwd}\0${entry.command}`
    if (entry.blocked === true) {
      blocked.push({ ts: entry.ts, command: entry.command, cwd: entry.cwd })
    } else {
      // a later unblocked run of the same command counts as handled
      approved.add(key)
    }
  }

  // newest first; drop attempts that were subsequently approved
  return blocked
    .filter((op) => !approved.has(`${op.cwd}\0${op.command}`))
    .slice(-20)
    .reverse()
}

export async function approveAndRun(
  workspace: WorkspaceRoot,
  scope: AgentScope,
  op: BlockedOp
): Promise<CommandResult> {
  const task =
    scope.kind === 'task' ? workspace.tasks.find((candidate) => candidate.id === scope.taskId) : undefined
  if (scope.kind === 'task' && !task) throw new Error(`Unknown task: ${scope.taskId}`)
  // The command must originate from this context's registered roots.
  // Compare canonical paths: the shim logs the shell's physical $PWD, which
  // differs from our records under symlinks (/var vs /private/var on macOS).
  const allowedCwds = new Set(
    (scope.kind === 'task'
      ? [task!.effectiveRootPath, workspace.path, ...task!.worktrees.map((wt) => wt.path)]
      : [workspace.path, ...workspace.repos.map((repo) => repo.path)]
    ).map(canonical)
  )
  if (!allowedCwds.has(canonical(op.cwd))) {
    throw new Error(
      `Refusing approval for a cwd outside ${scope.kind === 'task' ? 'the task' : 'Primary'}: ${op.cwd}`
    )
  }

  // runShell uses a login shell; macOS's /etc/zprofile runs path_helper,
  // which reorders PATH and would demote the shim below /usr/bin. Re-assert
  // the shim dir INSIDE the command so the approved run stays audited.
  const context = { workspaceId: workspace.id, scope }
  const auditedCommand = `export PATH=${JSON.stringify(shimDir(context))}:"$PATH"; ${op.command}`
  const shellResult = await runShell(auditedCommand, op.cwd, {
    ...shimEnv(context),
    GRIS_ADE_ALLOW_REMOTE: '1'
  })

  const opCwd = canonical(op.cwd)
  const repoId =
    scope.kind === 'task'
      ? task!.worktrees.find((worktree) => canonical(worktree.path) === opCwd)?.repoId
      : workspace.repos.find((repo) => canonical(repo.path) === opCwd)?.id

  const result: CommandResult = {
    target: { kind: 'workspace-root' },
    repoId,
    cwd: op.cwd,
    command: op.command,
    ...shellResult
  }

  // surface the outcome in the grouped output panel
  update((draft) => {
    draft.lastCommandRun = {
      id: randomUUID(),
      label: `approved: ${op.command}`,
      startedAt: new Date().toISOString(),
      finished: true,
      results: [result]
    }
  })

  return result
}
