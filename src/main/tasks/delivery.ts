import { randomUUID } from 'node:crypto'
import { agentSessionScope } from '@shared/agentScope'
import type {
  CommandResult,
  RepositoryRecord,
  TaskDeliveryCheck,
  TaskDeliveryCheckKind,
  TaskFinishPlan,
  TaskFinishRepoPlan,
  TaskRecord,
  WorkspaceRoot,
  WorktreeRecord
} from '@shared/types'
import { appendAudit } from '../commands/audit'
import { runShell } from '../commands/runner'
import { runGit } from '../git/exec'
import { getRepoStatus } from '../git/status'
import { remoteInfo } from '../git/sync'
import { getState, update } from '../store'
import { refreshGitStatus } from '../workspace/registry'

function mustGetWorkspace(workspaceId: string): WorkspaceRoot {
  const workspace = getState().workspaces.find((candidate) => candidate.id === workspaceId)
  if (!workspace) throw new Error(`Unknown workspace: ${workspaceId}`)
  return workspace
}

function mustGetTask(workspace: WorkspaceRoot, taskId: string): TaskRecord {
  const task = workspace.tasks.find((candidate) => candidate.id === taskId)
  if (!task) throw new Error(`Unknown task: ${taskId}`)
  if (task.status !== 'active') throw new Error(`Task '${task.title}' is not active`)
  return task
}

function repoFor(workspace: WorkspaceRoot, worktree: WorktreeRecord): RepositoryRecord {
  const repo = workspace.repos.find((candidate) => candidate.id === worktree.repoId)
  if (!repo) throw new Error(`Unknown repository: ${worktree.repoId}`)
  return repo
}

async function refSha(dir: string, ref: string): Promise<string | undefined> {
  const result = await runGit(dir, ['rev-parse', '--verify', `${ref}^{commit}`], {
    allowFail: true
  })
  return result.code === 0 ? result.stdout.trim() : undefined
}

async function countRange(dir: string, range: string): Promise<number> {
  const result = await runGit(dir, ['rev-list', '--count', range])
  return Number(result.stdout.trim()) || 0
}

async function isAncestor(dir: string, ancestor: string, descendant: string): Promise<boolean> {
  return (
    await runGit(dir, ['merge-base', '--is-ancestor', ancestor, descendant], {
      allowFail: true
    })
  ).code === 0
}

async function mergeForecast(
  dir: string,
  baseRef: string,
  committedAhead: number,
  baseAhead: number
): Promise<'ok' | 'conflict' | 'error'> {
  if (committedAhead === 0 || baseAhead === 0) return 'ok'
  // merge-tree changes no refs or working-copy files. --write-tree may add
  // unreachable objects, but gives a reliable conflict exit code.
  const result = await runGit(dir, ['merge-tree', '--write-tree', '--quiet', baseRef, 'HEAD'], {
    allowFail: true
  })
  return result.code === 0 ? 'ok' : result.code === 1 ? 'conflict' : 'error'
}

function githubSlug(remoteUrl: string | undefined): string | undefined {
  if (!remoteUrl) return undefined
  const match = /github\.com(?::|\/)([^/\s]+)\/([^/\s]+?)(?:\.git)?$/.exec(remoteUrl)
  return match ? `${match[1]}/${match[2]}` : undefined
}

/** GitHub compare is a handoff, not a remote mutation. Non-GitHub remotes
 * simply omit it and keep Source Control as the delivery escape hatch. */
export function githubCompareUrl(
  remoteUrl: string | undefined,
  baseRef: string,
  branch: string
): string | undefined {
  const slug = githubSlug(remoteUrl)
  if (!slug) return undefined
  const base = baseRef.startsWith('origin/') ? baseRef.slice('origin/'.length) : baseRef
  return `https://github.com/${slug}/compare/${encodeURIComponent(base)}...${encodeURIComponent(branch)}?expand=1`
}

function verificationFor(
  task: TaskRecord,
  repoId: string,
  headSha: string
): Pick<TaskFinishRepoPlan, 'verification' | 'checks'> {
  const verification = task.delivery?.verification
  if (!verification) return { verification: 'not-run', checks: [] }
  const checks = verification.checks.filter((check) => check.repoId === repoId)
  if (verification.heads[repoId] !== headSha || checks.length !== 2) {
    return { verification: 'stale', checks }
  }
  return {
    verification: checks.some((check) => check.status === 'failed') ? 'failed' : 'passed',
    checks
  }
}

async function planRepo(
  workspace: WorkspaceRoot,
  task: TaskRecord,
  worktree: WorktreeRecord
): Promise<TaskFinishRepoPlan> {
  const repo = repoFor(workspace, worktree)
  const baseRef = worktree.baseRef ?? repo.baseBranch
  const empty: TaskFinishRepoPlan = {
    repoId: repo.id,
    repoName: repo.name,
    worktreeId: worktree.id,
    branch: worktree.branch,
    baseRef,
    setupState: worktree.setupState,
    dirty: false,
    conflicted: [],
    detached: false,
    committedAhead: 0,
    baseAhead: 0,
    noChanges: false,
    mergeConflict: false,
    deliveredToBase: false,
    remote: null,
    hasUpstream: false,
    unpushedCommits: 0,
    verification: 'not-run',
    checks: [],
    blockers: [],
    warnings: []
  }
  if (worktree.setupState !== 'ready') {
    empty.blockers.push(
      worktree.setupState === 'failed'
        ? `Worktree setup failed: ${worktree.setupError ?? 'unknown error'}`
        : 'Worktree setup is still pending.'
    )
    return empty
  }

  const [status, baseSha, remote] = await Promise.all([
    getRepoStatus(repo.id, worktree.path),
    refSha(worktree.path, baseRef),
    remoteInfo(worktree.path)
  ])
  empty.headSha = status.headSha
  empty.baseSha = baseSha
  empty.dirty = status.dirty
  empty.conflicted = status.conflicted
  empty.detached = status.detached
  empty.remote = remote.remote
  empty.hasUpstream = status.hasUpstream
  empty.unpushedCommits = status.ahead
  empty.compareUrl = githubCompareUrl(repo.remoteUrl, baseRef, worktree.branch)

  if (!baseSha) {
    empty.blockers.push(`Base ref '${baseRef}' is unavailable.`)
    return empty
  }
  if (!status.headSha) {
    empty.blockers.push('The task branch has no commits yet.')
    return empty
  }

  const [committedAhead, baseAhead, deliveredToBase] = await Promise.all([
    countRange(worktree.path, `${baseRef}..HEAD`),
    countRange(worktree.path, `HEAD..${baseRef}`),
    isAncestor(worktree.path, 'HEAD', baseRef)
  ])
  const forecast = await mergeForecast(worktree.path, baseRef, committedAhead, baseAhead)
  const verification = verificationFor(task, repo.id, status.headSha)
  Object.assign(empty, {
    committedAhead,
    baseAhead,
    noChanges: status.headSha === baseSha,
    deliveredToBase,
    mergeConflict: forecast === 'conflict',
    ...verification
  })

  if (status.detached) empty.blockers.push('Task worktree is in detached HEAD state.')
  if (status.conflicted.length > 0) {
    empty.blockers.push(`${status.conflicted.length} unresolved conflict(s).`)
  }
  if (status.dirty) {
    empty.blockers.push('Uncommitted changes must be committed or handled manually.')
  }
  if (forecast === 'conflict') {
    empty.blockers.push(`The task branch conflicts with '${baseRef}'.`)
  } else if (forecast === 'error') {
    empty.blockers.push(`Could not forecast a merge with '${baseRef}'.`)
  }

  if (empty.noChanges) empty.warnings.push('The task head currently matches its base.')
  if (committedAhead > 0 && !remote.remote) {
    empty.warnings.push('No remote is configured; delivery must remain local.')
  } else if (committedAhead > 0 && (!status.hasUpstream || status.ahead > 0)) {
    empty.warnings.push(
      status.hasUpstream
        ? `${status.ahead} commit(s) have not been pushed.`
        : 'The task branch has not been published.'
    )
  }
  if (committedAhead > 0 && baseAhead > 0 && forecast === 'ok') {
    empty.warnings.push(`'${baseRef}' advanced by ${baseAhead} commit(s); merge forecast is clean.`)
  }
  if (verification.verification === 'stale') {
    empty.warnings.push('Verification is stale because the task head changed.')
  } else if (verification.verification === 'failed') {
    empty.warnings.push('One or more configured delivery checks failed.')
  }
  return empty
}

export async function planTaskFinish(workspaceId: string, taskId: string): Promise<TaskFinishPlan> {
  const workspace = mustGetWorkspace(workspaceId)
  const task = mustGetTask(workspace, taskId)
  const repos = await Promise.all(task.worktrees.map((worktree) => planRepo(workspace, task, worktree)))
  const runningAgentCount = getState().agentSessions.filter((session) => {
    const scope = agentSessionScope(session)
    return session.status === 'running' && scope.kind === 'task' && scope.taskId === task.id
  }).length
  const blockers = runningAgentCount > 0 || repos.some((repo) => repo.blockers.length > 0)
  // Verify every repository, including HEAD === base. After a fast-forward,
  // equality cannot prove whether a branch was always empty or was delivered.
  const verified = repos.length > 0 && repos.every((repo) => repo.verification === 'passed')
  const contained = repos.every((repo) => repo.noChanges || repo.deliveredToBase)
  const confirmedHeads = task.delivery?.confirmedHeads
  const confirmationCurrent =
    !!task.delivery?.confirmedAt &&
    !!confirmedHeads &&
    runningAgentCount === 0 &&
    repos.every((repo) => !!repo.headSha && confirmedHeads[repo.repoId] === repo.headSha) &&
    contained
  const canConfirmDelivery = !blockers && contained && verified
  const canVerify = !blockers && repos.length > 0 && !confirmationCurrent
  const status: TaskFinishPlan['status'] = confirmationCurrent
    ? 'delivered'
    : blockers
      ? 'blocked'
      : canConfirmDelivery
        ? 'ready-to-confirm'
        : verified
          ? 'ready-to-deliver'
          : 'needs-verification'
  return {
    workspaceId,
    taskId,
    taskTitle: task.title,
    taskSlug: task.slug,
    refreshedAt: new Date().toISOString(),
    status,
    canVerify,
    canConfirmDelivery,
    cleanupEligible: confirmationCurrent,
    verifiedAt: task.delivery?.verification?.completedAt,
    confirmedAt: confirmationCurrent ? task.delivery?.confirmedAt : undefined,
    runningAgentCount,
    repos
  }
}

export async function verifyTaskDelivery(
  workspaceId: string,
  taskId: string
): Promise<TaskFinishPlan> {
  const before = await planTaskFinish(workspaceId, taskId)
  if (!before.canVerify) {
    if (before.runningAgentCount > 0) {
      throw new Error('Delivery checks cannot run while a managed task agent is active.')
    }
    throw new Error('Delivery checks require clean, committed, conflict-free task worktrees.')
  }
  const workspace = mustGetWorkspace(workspaceId)
  const task = mustGetTask(workspace, taskId)
  const startedAt = new Date().toISOString()
  const executions = await runDeliveryChecks(workspace, task, before.repos)
  const checks: TaskDeliveryCheck[] = executions.map(({ kind, result }) => ({
    repoId: result.repoId!,
    kind,
    status: result.exitCode === null ? 'skipped' : result.exitCode === 0 ? 'passed' : 'failed',
    command: result.exitCode === null ? undefined : result.command,
    exitCode: result.exitCode,
    durationMs: result.durationMs
  }))
  // Bind verification to the exact heads observed before commands began. If
  // an agent, hook, or command creates a commit while checks run, the next
  // live plan marks these results stale instead of blessing the newer head.
  const heads: Record<string, string> = {}
  for (const repo of before.repos) {
    if (!repo.headSha) throw new Error(`Repository '${repo.repoName}' has no task head.`)
    heads[repo.repoId] = repo.headSha
  }
  update((draft) => {
    const current = draft.workspaces
      .find((candidate) => candidate.id === workspaceId)
      ?.tasks.find((candidate) => candidate.id === taskId)
    if (!current || current.status !== 'active') return
    current.delivery = {
      verification: {
        id: randomUUID(),
        startedAt,
        completedAt: new Date().toISOString(),
        heads,
        checks
      }
    }
  })
  await refreshGitStatus(workspaceId)
  return planTaskFinish(workspaceId, taskId)
}

interface DeliveryExecution {
  kind: TaskDeliveryCheckKind
  result: CommandResult
}

async function runDeliveryChecks(
  workspace: WorkspaceRoot,
  task: TaskRecord,
  plans: TaskFinishRepoPlan[]
): Promise<DeliveryExecution[]> {
  const repoIds = plans.map((plan) => plan.repoId)
  const target = { kind: 'selected', repoIds } as const
  const runId = randomUUID()
  update((draft) => {
    draft.lastCommandRun = {
      id: runId,
      label: `Finish · ${task.title}`,
      startedAt: new Date().toISOString(),
      finished: false,
      results: []
    }
  })

  const grouped = await Promise.all(
    plans.map(async (plan): Promise<DeliveryExecution[]> => {
      const repo = workspace.repos.find((candidate) => candidate.id === plan.repoId)
      const worktree = task.worktrees.find((candidate) => candidate.id === plan.worktreeId)
      if (!repo || !worktree || worktree.setupState !== 'ready') {
        throw new Error(`Task checkout for '${plan.repoName}' is unavailable.`)
      }

      const results: DeliveryExecution[] = []
      // Keep test/build sequential inside each repository: profiles commonly
      // share generated output directories and caches.
      for (const kind of ['test', 'build'] as const) {
        const command = repo.commandProfile.commands[kind]
        if (!command) {
          results.push({
            kind,
            result: {
              target,
              repoId: repo.id,
              cwd: worktree.path,
              command: `(no ${kind} command in profile)`,
              exitCode: null,
              stdout: '',
              stderr: '',
              durationMs: 0
            }
          })
          continue
        }

        const shellResult = await runShell(command, worktree.path, repo.commandProfile.env)
        await appendAudit({
          ts: new Date().toISOString(),
          source: 'runner',
          taskId: task.id,
          repoId: repo.id,
          cwd: worktree.path,
          command,
          exitCode: shellResult.exitCode ?? undefined
        })
        results.push({
          kind,
          result: {
            target,
            repoId: repo.id,
            cwd: worktree.path,
            command,
            ...shellResult
          }
        })
      }
      return results
    })
  )
  const executions = grouped.flat()

  update((draft) => {
    if (draft.lastCommandRun?.id === runId) {
      draft.lastCommandRun.results = executions.map(({ result }) => result)
      draft.lastCommandRun.finished = true
    }
    for (const { kind, result } of executions) {
      if (kind === 'test' && result.repoId && result.exitCode !== null) {
        draft.testStatus[result.repoId] = result.exitCode === 0 ? 'passed' : 'failed'
      }
    }
  })
  return executions
}

export async function confirmTaskDelivery(
  workspaceId: string,
  taskId: string
): Promise<TaskFinishPlan> {
  const plan = await planTaskFinish(workspaceId, taskId)
  if (!plan.canConfirmDelivery) {
    throw new Error('Every configured base must contain its verified task head before confirmation.')
  }
  const heads = Object.fromEntries(
    plan.repos.flatMap((repo) => (repo.headSha ? [[repo.repoId, repo.headSha]] : []))
  )
  update((draft) => {
    const task = draft.workspaces
      .find((candidate) => candidate.id === workspaceId)
      ?.tasks.find((candidate) => candidate.id === taskId)
    if (!task || !task.delivery?.verification) return
    task.delivery.confirmedAt = new Date().toISOString()
    task.delivery.confirmedHeads = heads
  })
  return planTaskFinish(workspaceId, taskId)
}
