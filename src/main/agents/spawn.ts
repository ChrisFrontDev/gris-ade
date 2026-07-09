import type { WorkspaceRoot } from '@shared/types'
import { createPty } from '../terminal/pty'
import { ensureShims, shimEnv } from '../terminal/shim'
import { appendTranscriptChunk, recordSessionExit, recordSessionStart } from './history'
import { markAgentExited, registerAgentSession } from './sessions'

export type AgentCli = 'claude' | 'codex'

/**
 * Launch flags: agents run with permission prompts bypassed by default (the
 * user's explicit choice — agents inside task worktrees shouldn't stall on
 * approvals). gris-ade's own boundaries still hold: settings.json deny
 * rules are enforced in bypass mode, the PATH shim gates remote git, and
 * the cwd scopes the agent to its worktree.
 */
const AGENT_ARGS: Record<AgentCli, string[]> = {
  claude: ['--dangerously-skip-permissions'],
  codex: ['--dangerously-bypass-approvals-and-sandbox']
}

/**
 * Launch an agent CLI inside a task PTY. The strongest boundary is the cwd:
 * with a repoId the agent starts inside exactly one repo's worktree; without
 * one it starts at the task's effective root (the multi-repo scope). The
 * shim PATH audits/gates git either way — enforcement is env-based, not
 * cwd-based. .claude/settings.json was written into each worktree at task
 * creation.
 */
export async function spawnAgent(
  workspace: WorkspaceRoot,
  taskId: string,
  repoId: string | undefined,
  agent: AgentCli
): Promise<{ id: string; cwd: string; label: string }> {
  const task = workspace.tasks.find((t) => t.id === taskId)
  if (!task) throw new Error(`Unknown task: ${taskId}`)

  let cwd: string
  let worktreeId: string | undefined
  let label: string
  if (repoId) {
    const worktree = task.worktrees.find((wt) => wt.repoId === repoId && wt.setupState === 'ready')
    if (!worktree) throw new Error('No ready worktree for this repo in the task')
    const repo = workspace.repos.find((r) => r.id === repoId)
    cwd = worktree.path
    worktreeId = worktree.id
    label = `${agent} · ${repo?.name ?? repoId}`
  } else {
    if (!task.worktrees.some((wt) => wt.setupState === 'ready')) {
      throw new Error('No ready worktree in the task yet')
    }
    cwd = task.effectiveRootPath
    label = `${agent} · ${task.slug} (root)`
  }

  await ensureShims(taskId)
  const { id } = createPty({
    cwd,
    shell: agent,
    args: AGENT_ARGS[agent],
    env: shimEnv(taskId),
    onExit: (ptyId, exitCode) => {
      markAgentExited(ptyId, exitCode)
      void recordSessionExit(ptyId, exitCode)
    },
    onData: appendTranscriptChunk
  })
  const record = registerAgentSession({
    id,
    workspaceId: workspace.id,
    taskId,
    repoId,
    worktreeId,
    agent
  })
  void recordSessionStart(record)
  return { id, cwd, label }
}
