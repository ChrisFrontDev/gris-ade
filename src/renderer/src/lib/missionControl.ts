import { agentSessionScope } from '@shared/agentScope'
import type { AppState } from '@shared/types'
import { plural } from './utils'

export type AttentionKind =
  | 'approval'
  | 'status-error'
  | 'conflicts'
  | 'setup-failed'
  | 'agent-failed'
  | 'tests-failed'
  | 'violation'
  | 'unpushed'
  | 'dirty'

export interface AttentionItem {
  key: string
  kind: AttentionKind
  workspaceName: string
  title: string
  detail?: string
  /** set when the item belongs to one repo — drives the pod-marker dot */
  repoName?: string
}

/** One attention language across Fleet and Harbor: same kinds, same tones. */
export function attentionChipVariant(kind: AttentionKind): 'ok' | 'pending' | 'danger' | 'neutral' {
  switch (kind) {
    case 'status-error':
    case 'conflicts':
    case 'setup-failed':
    case 'agent-failed':
      return 'danger'
    case 'approval':
    case 'tests-failed':
    case 'violation':
    case 'dirty':
      return 'pending'
    case 'unpushed':
      return 'neutral'
  }
}

export function attentionKindLabel(kind: AttentionKind): string {
  return kind.replace('-', ' ')
}

const KIND_PRIORITY: Record<AttentionKind, number> = {
  approval: 0,
  'status-error': 1,
  conflicts: 2,
  'setup-failed': 3,
  'agent-failed': 4,
  'tests-failed': 5,
  violation: 6,
  unpushed: 7,
  dirty: 8
}

export function rankAttention(items: AttentionItem[]): AttentionItem[] {
  return [...items].sort((left, right) => KIND_PRIORITY[left.kind] - KIND_PRIORITY[right.kind])
}

/** Derive task and Primary attention from authoritative AppState. */
export function collectAttention(state: AppState): AttentionItem[] {
  const items: AttentionItem[] = []
  for (const workspace of state.workspaces) {
    for (const task of workspace.tasks) {
      if (task.status !== 'active') continue
      for (const worktree of task.worktrees) {
        const repoName =
          workspace.repos.find((repo) => repo.id === worktree.repoId)?.name ?? worktree.repoId
        if (worktree.setupState === 'failed') {
          items.push({
            key: `setup:${worktree.id}`,
            kind: 'setup-failed',
            workspaceName: workspace.name,
            title: `${task.slug} · ${repoName} worktree failed`,
            detail: worktree.setupError,
            repoName
          })
        }
        const status = state.worktreeGitStatus[worktree.id]
        if (status?.conflicted.length) {
          items.push({
            key: `conflict:${worktree.id}`,
            kind: 'conflicts',
            workspaceName: workspace.name,
            title: `${task.slug} · ${repoName}: ${plural(status.conflicted.length, 'conflicted file')}`,
            repoName
          })
        } else if (status && status.ahead > 0) {
          items.push({
            key: `unpushed:${worktree.id}`,
            kind: 'unpushed',
            workspaceName: workspace.name,
            title: `${task.slug} · ${repoName}: ${plural(status.ahead, 'commit')} not pushed`,
            repoName
          })
        } else if (status?.dirty) {
          items.push({
            key: `dirty:${worktree.id}`,
            kind: 'dirty',
            workspaceName: workspace.name,
            title: `${task.slug} · ${repoName}: uncommitted changes`,
            repoName
          })
        }
      }
    }
    for (const repo of workspace.repos) {
      const statusError = state.gitStatusErrors[repo.id]
      if (statusError) {
        // a failed refresh drops the stale entry, so no dirty/unpushed item
        // exists for this repo — the error IS its attention item
        items.push({
          key: `status-error:${repo.id}`,
          kind: 'status-error',
          workspaceName: workspace.name,
          title: `Primary · ${repo.name}: git status failed`,
          detail: statusError,
          repoName: repo.name
        })
      }
      if (state.testStatus[repo.id] === 'failed') {
        items.push({
          key: `tests:${repo.id}`,
          kind: 'tests-failed',
          workspaceName: workspace.name,
          title: `${repo.name}: tests failing`,
          repoName: repo.name
        })
      }
      const status = state.gitStatus[repo.id]
      if (status?.conflicted.length) {
        items.push({
          key: `conflict:${repo.id}`,
          kind: 'conflicts',
          workspaceName: workspace.name,
          title: `Primary · ${repo.name}: ${plural(status.conflicted.length, 'conflicted file')}`,
          repoName: repo.name
        })
      } else if (status && status.ahead > 0) {
        items.push({
          key: `unpushed:${repo.id}`,
          kind: 'unpushed',
          workspaceName: workspace.name,
          title: `Primary · ${repo.name}: ${plural(status.ahead, 'commit')} not pushed`,
          repoName: repo.name
        })
      } else if (status?.dirty) {
        items.push({
          key: `dirty:${repo.id}`,
          kind: 'dirty',
          workspaceName: workspace.name,
          title: `Primary · ${repo.name}: uncommitted changes`,
          repoName: repo.name
        })
      }
    }
  }
  for (const session of state.agentSessions) {
    if (session.status === 'exited' && session.exitCode !== 0) {
      const workspace = state.workspaces.find((candidate) => candidate.id === session.workspaceId)
      const repoName = session.repoId
        ? (workspace?.repos.find((repo) => repo.id === session.repoId)?.name ??
          `#${session.repoId.slice(0, 8)}`)
        : 'root'
      items.push({
        key: `agent:${session.id}`,
        kind: 'agent-failed',
        workspaceName: workspace?.name ?? '?',
        title: `${session.agent} exited ${session.exitCode} in ${repoName}`,
        repoName: session.repoId ? repoName : undefined
      })
    }
  }
  for (const violation of state.violations.slice(-5)) {
    items.push({
      key: `violation:${violation.ts}${violation.ptyId}`,
      kind: 'violation',
      workspaceName: '',
      title: 'shim bypass sighted',
      detail: violation.command
    })
  }
  return items
}

export interface AttentionDestination {
  workspaceId: string
  taskId?: string
  gitTarget?: { repoId: string; worktreeId?: string }
  tabId?: string
  overview?: boolean
}

export function resolveAttentionDestination(
  item: AttentionItem,
  state: AppState
): AttentionDestination | undefined {
  const [, kindId] = item.key.split(':')
  if (
    item.kind === 'unpushed' ||
    item.kind === 'dirty' ||
    item.kind === 'conflicts' ||
    item.kind === 'status-error'
  ) {
    for (const workspace of state.workspaces) {
      const repo = workspace.repos.find((candidate) => candidate.id === kindId)
      if (repo) return { workspaceId: workspace.id, gitTarget: { repoId: repo.id } }
      for (const task of workspace.tasks) {
        const worktree = task.worktrees.find((candidate) => candidate.id === kindId)
        if (worktree) {
          return {
            workspaceId: workspace.id,
            taskId: task.id,
            gitTarget: { repoId: worktree.repoId, worktreeId: worktree.id }
          }
        }
      }
    }
  }
  if (item.kind === 'agent-failed') {
    const session = state.agentSessions.find((candidate) => candidate.id === kindId)
    if (!session) return undefined
    const scope = agentSessionScope(session)
    return {
      workspaceId: session.workspaceId,
      taskId: scope.kind === 'task' ? scope.taskId : undefined,
      tabId: `term:${session.id}`
    }
  }
  if (item.kind === 'setup-failed') {
    for (const workspace of state.workspaces) {
      const task = workspace.tasks.find((candidate) =>
        candidate.worktrees.some((worktree) => worktree.id === kindId)
      )
      if (task) return { workspaceId: workspace.id, taskId: task.id, overview: true }
    }
  }
  if (item.kind === 'tests-failed') {
    const workspace = state.workspaces.find((candidate) => candidate.name === item.workspaceName)
    if (workspace) return { workspaceId: workspace.id, overview: true }
  }
  return undefined
}

/** Board-header triage chip: everything Fleet would show in Needs attention —
 *  ranked items plus pending remote-op approvals (which Fleet renders inline). */
export function fleetAttentionCount(state: AppState): number {
  return collectAttention(state).length + state.pendingRemoteOps.length
}
