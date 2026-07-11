import type { WorkspaceRoot } from '@shared/types'
import { createPty } from '../terminal/pty'
import { ensureShims, shimEnv } from '../terminal/shim'
import { appendTranscriptChunk, recordSessionExit, recordSessionStart } from './history'
import { startAgentActivityMonitor } from './activity'
import { codexActivityArgs, ensureClaudeActivityPlugin } from './hooks'
import { markAgentActivity, markAgentExited, registerAgentSession } from './sessions'

export type AgentCli = 'claude' | 'codex'

/**
 * Launch flags: agents run with permission prompts bypassed by default (the
 * user's explicit choice — agents inside task worktrees shouldn't stall on
 * approvals). gris-ade's boundaries are the audited PATH shim (gates remote
 * git) and the cwd scoping the agent to its worktree.
 */
async function agentArgs(agent: AgentCli): Promise<string[]> {
  if (agent === 'claude') {
    return ['--dangerously-skip-permissions', '--plugin-dir', await ensureClaudeActivityPlugin()]
  }
  return ['--dangerously-bypass-approvals-and-sandbox', ...codexActivityArgs()]
}

/**
 * Launch an agent CLI inside a task PTY. The strongest boundary is the cwd:
 * with a repoId the agent starts inside exactly one repo's worktree; without
 * one it starts at the task's effective root (the multi-repo scope). The
 * shim PATH audits/gates git either way — enforcement is env-based, not
 * cwd-based.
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
  let id = ''
  const activityMonitor = await startAgentActivityMonitor((activity, at) => {
    if (id) markAgentActivity(id, activity, at)
  })
  try {
    const created = createPty({
      cwd,
      shell: agent,
      args: await agentArgs(agent),
      env: { ...shimEnv(taskId), ...activityMonitor.env },
      onExit: (ptyId, exitCode) => {
        activityMonitor.dispose()
        markAgentExited(ptyId, exitCode)
        void recordSessionExit(ptyId, exitCode)
      },
      onData: appendTranscriptChunk,
      onInput: (ptyId, data) => {
        if (data.includes('\r') || data.includes('\n')) markAgentActivity(ptyId, 'working')
      }
    })
    id = created.id
  } catch (cause) {
    activityMonitor.dispose()
    throw cause
  }
  const record = registerAgentSession({
    id,
    title: label,
    cwd,
    workspaceId: workspace.id,
    taskId,
    repoId,
    worktreeId,
    agent
  })
  void recordSessionStart(record)
  return { id, cwd, label }
}
