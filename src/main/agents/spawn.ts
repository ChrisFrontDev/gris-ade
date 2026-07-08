import type { WorkspaceRoot } from '@shared/types'
import { createPty } from '../terminal/pty'
import { ensureShims, shimEnv } from '../terminal/shim'
import { markAgentExited, registerAgentSession } from './sessions'

export type AgentCli = 'claude' | 'codex'

/**
 * Launch an agent CLI inside a task worktree PTY. The strongest boundary is
 * the cwd: the agent starts inside exactly one repo's worktree. The shim
 * PATH audits/gates git; CLAUDE.md/AGENTS.md/.claude/settings.json were
 * written into the worktree at task creation.
 */
export async function spawnAgent(
  workspace: WorkspaceRoot,
  taskId: string,
  repoId: string,
  agent: AgentCli
): Promise<{ id: string; cwd: string; label: string }> {
  const task = workspace.tasks.find((t) => t.id === taskId)
  if (!task) throw new Error(`Unknown task: ${taskId}`)
  const worktree = task.worktrees.find((wt) => wt.repoId === repoId && wt.setupState === 'ready')
  if (!worktree) throw new Error('No ready worktree for this repo in the task')
  const repo = workspace.repos.find((r) => r.id === repoId)

  await ensureShims(taskId)
  const { id } = createPty({
    cwd: worktree.path,
    shell: agent,
    args: [],
    env: shimEnv(taskId),
    onExit: markAgentExited
  })
  registerAgentSession({
    id,
    workspaceId: workspace.id,
    taskId,
    repoId,
    worktreeId: worktree.id,
    agent
  })
  return { id, cwd: worktree.path, label: `${agent} · ${repo?.name ?? repoId}` }
}
