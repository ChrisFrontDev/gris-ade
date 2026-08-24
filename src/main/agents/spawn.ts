import type { AgentScope, WorkspaceRoot } from '@shared/types'
import { isAgentCli, type AgentCli } from '@shared/agentCatalog'
import { createPty } from '../terminal/pty'
import { ensureShims, shimEnv } from '../terminal/shim'
import {
  appendTranscriptChunk,
  recordSessionExit,
  recordSessionProviderIdentity,
  recordSessionStart
} from './history'
import { startAgentActivityMonitor } from './activity'
import { codexActivityArgs, ensureClaudeActivityPlugin } from './hooks'
import {
  markAgentActivity,
  markAgentExited,
  markAgentProviderSession,
  registerAgentSession
} from './sessions'
import { captureAgentCheckpoint, persistAgentCheckpoint } from './checkpoint'

const PROVIDER_SESSION_ID_RE = /^[a-z0-9][a-z0-9_-]{7,127}$/i

/**
 * Launch flags: agents run with permission prompts bypassed by default (the
 * user's explicit choice — managed agents shouldn't stall on approvals).
 * gris-ade's boundaries are the audited PATH shim (gates remote git) and the
 * cwd scoping the agent to its registered Primary checkout or task worktree.
 */
async function agentArgs(agent: AgentCli, resumeSessionId?: string): Promise<string[]> {
  if (resumeSessionId && !PROVIDER_SESSION_ID_RE.test(resumeSessionId)) {
    throw new Error('Invalid provider session id')
  }
  if (agent === 'claude') {
    const args = [
      '--dangerously-skip-permissions',
      '--plugin-dir',
      await ensureClaudeActivityPlugin()
    ]
    return resumeSessionId ? [...args, '--resume', resumeSessionId] : args
  }
  if (agent === 'codex') {
    const args = ['--dangerously-bypass-approvals-and-sandbox', ...codexActivityArgs()]
    return resumeSessionId ? [...args, 'resume', resumeSessionId] : args
  }
  if (agent === 'kimi') {
    const args = ['--auto']
    return resumeSessionId ? [...args, '--session', resumeSessionId] : args
  }
  throw new Error(`Unsupported agent: ${String(agent)}`)
}

/**
 * Launch an agent CLI inside Primary or a task PTY. The strongest boundary
 * is the cwd: one registered primary checkout/worktree, or the selected
 * context root. The shim PATH audits/gates git in either scope.
 */
export async function spawnAgent(
  workspace: WorkspaceRoot,
  scope: AgentScope,
  repoId: string | undefined,
  agent: AgentCli,
  resumeSessionId?: string
): Promise<{ id: string; cwd: string; label: string }> {
  if (!isAgentCli(agent)) throw new Error(`Unsupported agent: ${String(agent)}`)
  if (resumeSessionId && !PROVIDER_SESSION_ID_RE.test(resumeSessionId)) {
    throw new Error('Invalid provider session id')
  }
  const task =
    scope.kind === 'task' ? workspace.tasks.find((candidate) => candidate.id === scope.taskId) : undefined
  if (scope.kind === 'task' && !task) throw new Error(`Unknown task: ${scope.taskId}`)

  let cwd: string
  let worktreeId: string | undefined
  let label: string
  if (repoId) {
    const repo = workspace.repos.find((r) => r.id === repoId)
    if (!repo) throw new Error(`Unknown repository: ${repoId}`)
    if (scope.kind === 'task') {
      const worktree = task?.worktrees.find(
        (candidate) => candidate.repoId === repoId && candidate.setupState === 'ready'
      )
      if (!worktree) throw new Error('No ready worktree for this repo in the task')
      cwd = worktree.path
      worktreeId = worktree.id
      label = `${agent} · ${repo.name}`
    } else {
      cwd = repo.path
      label = `${agent} · Primary · ${repo.name}`
    }
  } else {
    if (scope.kind === 'task' && !task?.worktrees.some((wt) => wt.setupState === 'ready')) {
      throw new Error('No ready worktree in the task yet')
    }
    cwd = scope.kind === 'task' ? task!.effectiveRootPath : workspace.path
    label = scope.kind === 'task' ? `${agent} · ${task!.slug} (root)` : `${agent} · Primary (root)`
  }

  const checkpointTargets = repoId
    ? [{ repoId, worktreeId, dir: cwd }]
    : scope.kind === 'primary'
      ? workspace.repos.map((repo) => ({ repoId: repo.id, dir: repo.path }))
      : task!.worktrees
          .filter((worktree) => worktree.setupState === 'ready')
          .map((worktree) => ({
            repoId: worktree.repoId,
            worktreeId: worktree.id,
            dir: worktree.path
          }))
  const capturedCheckpoint = await captureAgentCheckpoint(checkpointTargets)

  const executionScope = { workspaceId: workspace.id, scope }
  await ensureShims(executionScope)
  let id = ''
  const activityMonitor = await startAgentActivityMonitor((activity, at, providerSessionId) => {
    if (!id) return
    markAgentActivity(id, activity, at)
    if (providerSessionId) {
      markAgentProviderSession(id, providerSessionId)
      void recordSessionProviderIdentity(id, providerSessionId)
    }
  })
  try {
    const created = createPty({
      cwd,
      shell: agent,
      args: await agentArgs(agent, resumeSessionId),
      env: { ...shimEnv(executionScope), ...activityMonitor.env },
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
  let launchCheckpoint
  if (capturedCheckpoint) {
    try {
      await persistAgentCheckpoint(id, capturedCheckpoint)
      launchCheckpoint = capturedCheckpoint.checkpoint
    } catch {
      // An unavailable app-data snapshot must not turn checkpointing into a
      // launch gate. This session simply omits agent-specific review.
    }
  }
  const record = registerAgentSession({
    id,
    title: label,
    cwd,
    workspaceId: workspace.id,
    scope,
    repoId,
    worktreeId,
    agent,
    launchCheckpoint,
    providerSessionId: resumeSessionId
  })
  void recordSessionStart(record)
  return { id, cwd, label }
}
