import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { rmdir } from 'node:fs/promises'
import type {
  AgentLaunchCheckpoint,
  AgentMoveWorktreePlan,
  AgentMoveWorktreeRepoPlan,
  AgentSessionRecord,
  TaskRecord,
  WorkspaceRoot,
  WorktreeRecord
} from '@shared/types'
import { agentSessionScope } from '@shared/agentScope'
import { listAgentCheckpointDiffs } from '../agents/checkpoint'
import { findAgentSession, recordSessionRelocation } from '../agents/history'
import { branchExists } from '../git/branches'
import { runGit, withRepoLock } from '../git/exec'
import { getRepoStatus } from '../git/status'
import {
  addWorktreeExistingBranch,
  listWorktrees,
  removeWorktree,
  worktreePathExists
} from '../git/worktrees'
import { getState, update } from '../store'
import { refreshGitStatus } from '../workspace/registry'
import { taskWorktreeSetPath } from '../workspace/worktreeLocation'
import {
  assertWorktreesRootReady,
  computeEffectiveRoot,
  getWorktreesRootStatus
} from './effectiveRoot'
import { removeEmptyDirArtifact, taskWorktreePath } from './tasks'

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/

interface PromotionContext {
  session: AgentSessionRecord
  workspace: WorkspaceRoot
  plan: AgentMoveWorktreePlan
}

function canonical(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
}

function suggestedName(branches: string[], sessionId: string): { title: string; slug: string } {
  const unique = [...new Set(branches)]
  const source = unique.length === 1 ? unique[0] : `agent-${sessionId.slice(0, 8)}`
  const title = unique.length === 1 ? unique[0] : `Agent work ${sessionId.slice(0, 8)}`
  return { title, slug: slugify(source) || `agent-${sessionId.slice(0, 8)}` }
}

function invalid(
  reason: string,
  suggestedTitle = '',
  suggestedSlug = '',
  repos: AgentMoveWorktreeRepoPlan[] = []
): AgentMoveWorktreePlan {
  return { eligible: false, reason, suggestedTitle, suggestedSlug, repos }
}

function uniqueSuggestedSlug(
  workspace: WorkspaceRoot,
  initial: string,
  repoIds: string[]
): string {
  for (let suffix = 1; suffix < 1000; suffix += 1) {
    const tail = suffix === 1 ? '' : `-${suffix}`
    const candidate = `${initial.slice(0, 60 - tail.length)}${tail}`
    if (workspace.tasks.some((task) => task.slug === candidate)) continue
    if (
      repoIds.some((repoId) =>
        worktreePathExists(taskWorktreePath(workspace, candidate, repoId, repoIds))
      )
    ) {
      continue
    }
    return candidate
  }
  return `${initial.slice(0, 51)}-${randomUUID().slice(0, 8)}`
}

async function promotionContext(sessionId: string, requestedSlug?: string): Promise<PromotionContext> {
  const session = await findAgentSession(sessionId)
  if (!session) throw new Error(`Unknown agent session: ${sessionId}`)
  const workspace = getState().workspaces.find((candidate) => candidate.id === session.workspaceId)
  if (!workspace) throw new Error(`Unknown workspace: ${session.workspaceId}`)
  const scope = agentSessionScope(session)
  if (scope.kind !== 'primary') {
    return { session, workspace, plan: invalid('This session is already task-scoped.') }
  }
  if (session.status !== 'exited') {
    return { session, workspace, plan: invalid('Stop the running agent before moving its branch.') }
  }
  if (!session.providerSessionId) {
    return {
      session,
      workspace,
      plan: invalid('The provider session identity is unavailable, so resume cannot be retained.')
    }
  }
  if (!session.launchCheckpoint?.repos.length) {
    return {
      session,
      workspace,
      plan: invalid('This session predates launch checkpoints and cannot be moved safely.')
    }
  }
  if (session.launchCheckpoint.repos.some((repo) => repo.worktreeId)) {
    return { session, workspace, plan: invalid('The launch checkpoint is not a Primary checkout.') }
  }
  const rootStatus = await getWorktreesRootStatus(workspace)
  if (!rootStatus.ready) {
    return {
      session,
      workspace,
      plan: invalid(
        rootStatus.error ?? 'The configured worktree location must be excluded before creating worktrees.'
      )
    }
  }

  const checkpointRepos = session.launchCheckpoint.repos
  const repoRecords = checkpointRepos.map((checkpointRepo) => {
    const repo = workspace.repos.find((candidate) => candidate.id === checkpointRepo.repoId)
    if (!repo) throw new Error(`Registered repository no longer exists: ${checkpointRepo.repoId}`)
    return repo
  })
  const statuses = await Promise.all(
    repoRecords.map((repo) => getRepoStatus(repo.id, repo.path))
  )
  const firstDirty = statuses.find((status) => status.dirty)
  if (firstDirty) {
    const repo = repoRecords.find((candidate) => candidate.id === firstDirty.repoId)!
    return {
      session,
      workspace,
      plan: invalid(`${repo.name} is dirty. Commit or stash its changes manually first.`)
    }
  }
  const detached = statuses.find((status) => status.detached || !status.branch)
  if (detached) {
    const repo = repoRecords.find((candidate) => candidate.id === detached.repoId)!
    return { session, workspace, plan: invalid(`${repo.name} has a detached HEAD.`) }
  }

  let changesByRepo: Map<string, number>
  try {
    changesByRepo = new Map(
      (await listAgentCheckpointDiffs(session, workspace)).map((repo) => [
        repo.repoId,
        repo.files.length
      ])
    )
  } catch (cause) {
    return {
      session,
      workspace,
      plan: invalid(cause instanceof Error ? cause.message : String(cause))
    }
  }

  const moving: Array<{
    repo: WorkspaceRoot['repos'][number]
    branch: string
  }> = []
  for (let index = 0; index < repoRecords.length; index += 1) {
    const repo = repoRecords[index]
    const branch = statuses[index].branch!
    if (!(await branchExists(repo.path, repo.baseBranch))) {
      return {
        session,
        workspace,
        plan: invalid(`${repo.name}'s configured base '${repo.baseBranch}' is not a local branch.`)
      }
    }
    const baseCheckout = (await listWorktrees(repo.path)).find(
      (worktree) =>
        worktree.branch === repo.baseBranch && canonical(worktree.path) !== canonical(repo.path)
    )
    if (baseCheckout) {
      return {
        session,
        workspace,
        plan: invalid(
          `${repo.name}'s base branch '${repo.baseBranch}' is already checked out at ${baseCheckout.path}.`
        )
      }
    }
    if (branch === repo.baseBranch) {
      if ((changesByRepo.get(repo.id) ?? 0) > 0) {
        return {
          session,
          workspace,
          plan: invalid(
            `${repo.name}'s agent work is on the base branch '${repo.baseBranch}'. Create a working branch first.`
          )
        }
      }
      continue
    }
    moving.push({ repo, branch })
  }

  const suggested = suggestedName(
    moving.map((entry) => entry.branch),
    session.id
  )
  if (moving.length === 0) {
    return {
      session,
      workspace,
      plan: invalid('No non-base working branch is available to move.', suggested.title, suggested.slug)
    }
  }
  const repoIds = moving.map((entry) => entry.repo.id)
  const slug = requestedSlug ?? uniqueSuggestedSlug(workspace, suggested.slug, repoIds)
  if (!SLUG_RE.test(slug)) {
    return {
      session,
      workspace,
      plan: invalid(
        'Use a lowercase task slug containing only letters, numbers, and hyphens.',
        suggested.title,
        slug
      )
    }
  }
  if (workspace.tasks.some((task) => task.slug === slug)) {
    return {
      session,
      workspace,
      plan: invalid(`A task already uses the slug '${slug}'.`, suggested.title, slug)
    }
  }

  const repos = moving.map(({ repo, branch }) => ({
    repoId: repo.id,
    repoName: repo.name,
    branch,
    baseBranch: repo.baseBranch,
    worktreePath: taskWorktreePath(workspace, slug, repo.id, repoIds)
  }))
  const collision = repos.find((repo) => worktreePathExists(repo.worktreePath))
  if (collision) {
    return {
      session,
      workspace,
      plan: invalid(`Worktree path already exists: ${collision.worktreePath}`, suggested.title, slug, repos)
    }
  }
  return {
    session,
    workspace,
    plan: {
      eligible: true,
      suggestedTitle: suggested.title,
      suggestedSlug: slug,
      repos
    }
  }
}

/** Read-only live preflight for the confirmation dialog. */
export async function planPrimarySessionMove(
  sessionId: string,
  slug?: string
): Promise<AgentMoveWorktreePlan> {
  return (await promotionContext(sessionId, slug)).plan
}

async function rollbackPromotion(
  workspace: WorkspaceRoot,
  created: AgentMoveWorktreeRepoPlan[],
  switched: AgentMoveWorktreeRepoPlan[],
  slug: string
): Promise<void> {
  for (const entry of [...created].sort((left, right) => right.worktreePath.length - left.worktreePath.length)) {
    const repo = workspace.repos.find((candidate) => candidate.id === entry.repoId)
    if (repo) await removeWorktree(repo.path, entry.worktreePath, { force: true }).catch(() => {})
  }
  for (const entry of [...switched].reverse()) {
    const repo = workspace.repos.find((candidate) => candidate.id === entry.repoId)
    if (!repo) continue
    await withRepoLock(repo.path, () =>
      runGit(repo.path, ['switch', entry.branch]).then(() => undefined)
    ).catch(() => {})
  }
  await rmdir(taskWorktreeSetPath(workspace, slug)).catch(() => {})
}

function relocatedCheckpoint(
  checkpoint: AgentLaunchCheckpoint,
  worktrees: WorktreeRecord[]
): AgentLaunchCheckpoint {
  return {
    ...checkpoint,
    repos: checkpoint.repos.map((repoCheckpoint) => {
      const worktree = worktrees.find((candidate) => candidate.repoId === repoCheckpoint.repoId)
      return worktree ? { ...repoCheckpoint, worktreeId: worktree.id } : repoCheckpoint
    })
  }
}

/** Atomically move every eligible clean Primary branch into a new task. */
export async function movePrimarySessionToTask(
  sessionId: string,
  title: string,
  slug: string
): Promise<{ workspaceId: string; taskId: string }> {
  const context = await promotionContext(sessionId, slug)
  if (!context.plan.eligible) throw new Error(context.plan.reason ?? 'Session cannot be moved')
  const taskTitle = title.trim()
  if (!taskTitle) throw new Error('Task title is required')
  const { workspace, session, plan } = context
  const switched: AgentMoveWorktreeRepoPlan[] = []
  const created: AgentMoveWorktreeRepoPlan[] = []
  const startedAt = Date.now()

  try {
    for (const entry of plan.repos) {
      const repo = workspace.repos.find((candidate) => candidate.id === entry.repoId)!
      await withRepoLock(repo.path, async () => {
        const status = await getRepoStatus(repo.id, repo.path)
        if (status.dirty) throw new Error(`${repo.name} became dirty; move cancelled.`)
        if (status.branch !== entry.branch) {
          throw new Error(`${repo.name} changed branches; move cancelled.`)
        }
        await runGit(repo.path, ['switch', entry.baseBranch])
      })
      switched.push(entry)
    }
    await assertWorktreesRootReady(workspace)

    const root = workspace.rootRepoId
      ? plan.repos.find((entry) => entry.repoId === workspace.rootRepoId)
      : undefined
    const ordered = root ? [root, ...plan.repos.filter((entry) => entry !== root)] : plan.repos
    for (const entry of ordered) {
      const repo = workspace.repos.find((candidate) => candidate.id === entry.repoId)!
      await removeEmptyDirArtifact(entry.worktreePath)
      await addWorktreeExistingBranch(repo.path, entry.worktreePath, entry.branch)
      created.push(entry)
    }

    const worktrees: WorktreeRecord[] = plan.repos.map((entry) => ({
      id: randomUUID(),
      repoId: entry.repoId,
      path: entry.worktreePath,
      branch: entry.branch,
      baseRef: entry.baseBranch,
      origin: 'created',
      setupState: 'ready'
    }))
    const task: TaskRecord = {
      id: randomUUID(),
      slug,
      title: taskTitle,
      repoScopes: Object.fromEntries(
        workspace.repos.map((repo) => [
          repo.id,
          plan.repos.some((entry) => entry.repoId === repo.id) ? 'in-scope' : 'out-of-scope'
        ])
      ),
      worktreeSetPath: taskWorktreeSetPath(workspace, slug),
      worktrees,
      effectiveRootPath: workspace.path,
      createdAt: new Date().toISOString(),
      setupDurationMs: Date.now() - startedAt,
      status: 'active'
    }
    task.effectiveRootPath = computeEffectiveRoot(workspace, task)

    const checkpoint = relocatedCheckpoint(session.launchCheckpoint!, worktrees)
    const sessionWorktree = session.repoId
      ? worktrees.find((worktree) => worktree.repoId === session.repoId)
      : undefined
    const relocation = {
      scope: { kind: 'task', taskId: task.id } as const,
      cwd: sessionWorktree?.path ?? task.effectiveRootPath,
      worktreeId: sessionWorktree?.id,
      launchCheckpoint: checkpoint
    }
    await recordSessionRelocation(session.id, relocation)

    update((draft) => {
      const draftWorkspace = draft.workspaces.find((candidate) => candidate.id === workspace.id)
      if (!draftWorkspace) return
      draftWorkspace.tasks.push(task)
      draft.activeWorkspaceId = workspace.id
      draft.activeTaskId = task.id
      draftWorkspace.lastTaskId = task.id
      const live = draft.agentSessions.find((candidate) => candidate.id === session.id)
      if (live) Object.assign(live, relocation)
    })
    await refreshGitStatus(workspace.id).catch(() => undefined)
    return { workspaceId: workspace.id, taskId: task.id }
  } catch (cause) {
    await rollbackPromotion(workspace, created, switched, slug)
    throw cause
  }
}
