import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { readdir, rmdir } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import type {
  BoardColumn,
  CleanupDecision,
  CleanupPlanEntry,
  RepoTaskPlan,
  RepoTaskSpec,
  TaskRecord,
  WorkspaceRoot,
  WorktreeRecord
} from '@shared/types'
import { deriveColumn } from '@shared/board'
import { isGeneratedPath } from '@shared/generated'
import { branchExists, deleteBranch, isDetachedHead, resolveRef } from '../git/branches'
import { runGit } from '../git/exec'
import { planCleanup, validateCleanupDecisions } from '../git/cleanup'
import { getRepoStatus } from '../git/status'
import {
  addWorktreeExistingBranch,
  addWorktreeNewBranch,
  isWorktreeOf,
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

/**
 * LinkedWorktreeSet lifecycle: plan (read-only preflight) → create
 * (Promise.allSettled, partial failure is a first-class state) → cleanup
 * (policy-driven, per-repo confirmations).
 */

export async function planTask(
  workspaceId: string,
  slug: string,
  repoIds: string[]
): Promise<{
  repos: RepoTaskPlan[]
  worktreesRoot: Awaited<ReturnType<typeof getWorktreesRootStatus>>
}> {
  const workspace = mustGetWorkspace(workspaceId)
  const suggestedBranch = `task/${slug}`

  const repos = await Promise.all(
    repoIds.map(async (repoId): Promise<RepoTaskPlan> => {
      const repo = mustGetRepo(workspace, repoId)
      const worktreePath = taskWorktreePath(workspace, slug, repoId, repoIds)
      const pathExists = worktreePathExists(worktreePath)
      return {
        repoId,
        repoName: repo.name,
        worktreePath,
        suggestedBranch,
        baseRef: repo.baseBranch,
        branchExists: await branchExists(repo.path, suggestedBranch),
        pathExists,
        pathIsWorktreeOfRepo: pathExists ? await isWorktreeOf(repo.path, worktreePath) : false,
        detachedHead: await isDetachedHead(repo.path)
      }
    })
  )

  return { repos, worktreesRoot: await getWorktreesRootStatus(workspace) }
}

export async function createTask(
  workspaceId: string,
  title: string,
  slug: string,
  specs: RepoTaskSpec[]
): Promise<string> {
  const workspace = mustGetWorkspace(workspaceId)
  if (specs.length === 0) throw new Error('A task needs at least one in-scope repo')
  await assertWorktreesRootReady(workspace)

  const task: TaskRecord = {
    id: randomUUID(),
    slug,
    title,
    repoScopes: Object.fromEntries([
      ...workspace.repos.map((r) => [r.id, 'out-of-scope'] as const),
      ...specs.map((s) => [s.repoId, 'in-scope'] as const)
    ]),
    worktreeSetPath: taskWorktreeSetPath(workspace, slug),
    worktrees: specs.map(
      (spec): WorktreeRecord => ({
        id: randomUUID(),
        repoId: spec.repoId,
        path: taskWorktreePath(
          workspace,
          slug,
          spec.repoId,
          specs.map((s) => s.repoId)
        ),
        branch: spec.branch,
        baseRef: spec.baseRef,
        origin: spec.action === 'attach' ? 'attached' : 'created',
        setupState: 'pending'
      })
    ),
    effectiveRootPath: workspace.path,
    createdAt: new Date().toISOString(),
    status: 'active'
  }

  update((draft) => {
    draft.workspaces.find((w) => w.id === workspaceId)?.tasks.push(task)
  })

  const setupStarted = Date.now()
  // nested layout: the root repo's worktree is the spine the others live
  // inside — it must exist first, and if it fails, the nested children
  // cannot be created (they stay failed with a retry path)
  const rootSpec = workspace.rootRepoId
    ? specs.find((s) => s.repoId === workspace.rootRepoId)
    : undefined
  const childSpecs = specs.filter((s) => s !== rootSpec)
  if (rootSpec) {
    const rootWt = task.worktrees.find((wt) => wt.repoId === rootSpec.repoId)!
    await executeSpec(workspace, rootSpec, rootWt.id, task.id, workspaceId)
    if (mustGetWorktree(workspaceId, task.id, rootWt.id).setupState !== 'ready') {
      update((draft) => {
        const t = draft.workspaces
          .find((w) => w.id === workspaceId)
          ?.tasks.find((x) => x.id === task.id)
        for (const wt of t?.worktrees ?? []) {
          if (wt.id !== rootWt.id) {
            wt.setupState = 'failed'
            wt.setupError = 'root worktree failed — retry it first, then retry this one'
          }
        }
      })
    } else {
      await Promise.allSettled(
        childSpecs.map((spec) => {
          const worktree = task.worktrees.find((wt) => wt.repoId === spec.repoId)!
          return executeSpec(workspace, spec, worktree.id, task.id, workspaceId)
        })
      )
    }
  } else {
    await Promise.allSettled(
      specs.map((spec) => {
        const worktree = task.worktrees.find((wt) => wt.repoId === spec.repoId)!
        return executeSpec(workspace, spec, worktree.id, task.id, workspaceId)
      })
    )
  }

  update((draft) => {
    const ws = draft.workspaces.find((w) => w.id === workspaceId)
    const t = ws?.tasks.find((x) => x.id === task.id)
    if (ws && t) {
      t.effectiveRootPath = computeEffectiveRoot(ws, t)
      t.setupDurationMs = Date.now() - setupStarted
      // a freshly created task becomes the working context
      draft.activeTaskId = t.id
      ws.lastTaskId = t.id
    }
  })
  await refreshGitStatus(workspaceId)
  return task.id
}

async function executeSpec(
  workspace: WorkspaceRoot,
  spec: RepoTaskSpec,
  worktreeId: string,
  taskId: string,
  workspaceId: string
): Promise<void> {
  const repo = mustGetRepo(workspace, spec.repoId)
  const worktree = mustGetWorktree(workspaceId, taskId, worktreeId)

  const setState = (setupState: WorktreeRecord['setupState'], setupError?: string): void => {
    update((draft) => {
      const wt = draft.workspaces
        .find((w) => w.id === workspaceId)
        ?.tasks.find((t) => t.id === taskId)
        ?.worktrees.find((x) => x.id === worktreeId)
      if (wt) {
        wt.setupState = setupState
        wt.setupError = setupError
      }
    })
  }

  try {
    if (spec.action === 'attach') {
      // adopt an existing worktree: it must actually be a worktree of this
      // repo, on the expected branch (the plan step surfaced both facts)
      if (!(await isWorktreeOf(repo.path, worktree.path))) {
        throw new Error(`${worktree.path} is not a worktree of ${repo.name}`)
      }
    } else if (spec.action === 'reuse-branch') {
      await removeEmptyDirArtifact(worktree.path)
      await addWorktreeExistingBranch(repo.path, worktree.path, spec.branch)
    } else {
      await removeEmptyDirArtifact(worktree.path)
      if (worktreePathExists(worktree.path)) {
        throw new Error(`Path already exists: ${worktree.path} — pick a different path or attach`)
      }
      if (await branchExists(repo.path, spec.branch)) {
        throw new Error(
          `Branch '${spec.branch}' already exists in ${repo.name} — reuse it or pick another name`
        )
      }
      await addWorktreeNewBranch(repo.path, worktree.path, spec.branch, spec.baseRef)
    }
    setState('ready')
  } catch (error) {
    setState('failed', error instanceof Error ? error.message : String(error))
  }
}

/** The worktree another one physically nests inside, if any (nested layout). */
function containingWorktree(
  task: TaskRecord,
  worktree: WorktreeRecord
): WorktreeRecord | undefined {
  return task.worktrees.find(
    (other) => other.id !== worktree.id && worktree.path.startsWith(other.path + sep)
  )
}

/**
 * A stale gitlink in the ROOT repo (a nested repo once `git add`ed by
 * accident) materializes as an EMPTY directory when the root worktree is
 * checked out — exactly where a nested child worktree must go. An empty
 * dir holds no work; clear it instead of failing the child.
 */
export async function removeEmptyDirArtifact(path: string): Promise<void> {
  try {
    const entries = await readdir(path)
    if (entries.length === 0) await rmdir(path)
  } catch {
    // missing, or a file — the regular precheck/git handles those
  }
}

export async function retryWorktree(
  workspaceId: string,
  taskId: string,
  worktreeId: string,
  spec: RepoTaskSpec
): Promise<void> {
  const workspace = mustGetWorkspace(workspaceId)
  const task = mustGetTask(workspace, taskId)
  const record = task.worktrees.find((wt) => wt.id === worktreeId)
  if (!record) throw new Error(`Unknown worktree: ${worktreeId}`)
  // nested layout: creating a child inside a missing root would leave a
  // plain directory where the root worktree must go — refuse early
  const parent = containingWorktree(task, record)
  if (parent && parent.setupState !== 'ready') {
    throw new Error(
      `This worktree nests inside the ${mustGetRepo(workspace, parent.repoId).name} worktree — retry that one first`
    )
  }
  // a retry may change the branch or base — keep the record truthful
  update((draft) => {
    const wt = draft.workspaces
      .find((w) => w.id === workspaceId)
      ?.tasks.find((t) => t.id === taskId)
      ?.worktrees.find((x) => x.id === worktreeId)
    if (wt) {
      wt.branch = spec.branch
      wt.baseRef = spec.baseRef
    }
  })
  await executeSpec(workspace, spec, worktreeId, taskId, workspaceId)
  update((draft) => {
    const ws = draft.workspaces.find((w) => w.id === workspaceId)
    const t = ws?.tasks.find((x) => x.id === taskId)
    if (ws && t) t.effectiveRootPath = computeEffectiveRoot(ws, t)
  })
  await refreshGitStatus(workspaceId)
}

/**
 * Rename a task branch (PRD required action). Restricted to worktrees
 * gris-ade created — attached worktrees belong to an external tool whose
 * branch names we do not own.
 */
export async function renameWorktreeBranch(
  workspaceId: string,
  taskId: string,
  worktreeId: string,
  newBranch: string
): Promise<void> {
  const workspace = mustGetWorkspace(workspaceId)
  const task = mustGetTask(workspace, taskId)
  const worktree = task.worktrees.find((wt) => wt.id === worktreeId)
  if (!worktree) throw new Error(`Unknown worktree: ${worktreeId}`)
  if (worktree.origin !== 'created') {
    throw new Error('Branch rename is limited to worktrees gris-ade created')
  }
  if (worktree.setupState !== 'ready') throw new Error('Worktree is not ready')
  const repo = mustGetRepo(workspace, worktree.repoId)
  if (await branchExists(repo.path, newBranch)) {
    throw new Error(`Branch '${newBranch}' already exists in ${repo.name}`)
  }

  await runGit(worktree.path, ['branch', '-m', worktree.branch, newBranch])
  update((draft) => {
    const wt = draft.workspaces
      .find((w) => w.id === workspaceId)
      ?.tasks.find((t) => t.id === taskId)
      ?.worktrees.find((x) => x.id === worktreeId)
    if (wt) wt.branch = newBranch
  })
  await refreshGitStatus(workspaceId)
}

/**
 * Durably change the ref a worktree's review diffs compare against.
 * Unlike branch rename this is allowed for attached worktrees too —
 * baseRef is gris-ade review metadata, not a git object we mutate.
 */
export async function setWorktreeBaseRef(
  workspaceId: string,
  taskId: string,
  worktreeId: string,
  baseRef: string
): Promise<void> {
  const workspace = mustGetWorkspace(workspaceId)
  const task = mustGetTask(workspace, taskId)
  const worktree = task.worktrees.find((wt) => wt.id === worktreeId)
  if (!worktree) throw new Error(`Unknown worktree: ${worktreeId}`)
  if (worktree.setupState !== 'ready') throw new Error('Worktree is not ready')
  const ref = baseRef.trim()
  if (ref === '' || ref.startsWith('-')) throw new Error(`Invalid ref: '${baseRef}'`)

  // resolves against the worktree's object db so origin/* and SHAs work
  await resolveRef(worktree.path, ref)
  update((draft) => {
    const wt = draft.workspaces
      .find((w) => w.id === workspaceId)
      ?.tasks.find((t) => t.id === taskId)
      ?.worktrees.find((x) => x.id === worktreeId)
    if (wt) wt.baseRef = ref
  })
  await refreshGitStatus(workspaceId)
}

/**
 * Pin a task to a kanban column (null clears the pin). Main computes
 * derivedAtSet itself from the authoritative transient state — the pin
 * auto-releases the moment the derived column moves (see shared/board.ts).
 */
export function setTaskBoardColumn(
  workspaceId: string,
  taskId: string,
  column: BoardColumn | null
): void {
  const workspace = mustGetWorkspace(workspaceId)
  const task = mustGetTask(workspace, taskId)
  if (task.status !== 'active') throw new Error('Only active tasks can be placed on the board')
  update((draft) => {
    const t = draft.workspaces
      .find((w) => w.id === workspaceId)
      ?.tasks.find((x) => x.id === taskId)
    if (!t) return
    if (column === null) {
      t.board = undefined
      return
    }
    const derived = deriveColumn(t, {
      worktreeGitStatus: draft.worktreeGitStatus,
      agentSessions: draft.agentSessions
    })
    // dropping a card back on its derived column means "no opinion" — unpin
    t.board =
      column === derived
        ? undefined
        : { column, derivedAtSet: derived, setAt: new Date().toISOString() }
  })
}

export async function cleanupPlan(
  workspaceId: string,
  taskId: string
): Promise<{ entries: CleanupPlanEntry[] }> {
  const workspace = mustGetWorkspace(workspaceId)
  const task = mustGetTask(workspace, taskId)

  const dirtyByWorktreeId: Record<string, boolean> = {}
  await Promise.all(
    task.worktrees
      .filter((wt) => wt.setupState === 'ready' || worktreePathExists(wt.path))
      .map(async (wt) => {
        const status = await getRepoStatus(wt.id, wt.path)
        // gris-ade's generated files (.claude/settings.json) are
        // tooling, not task work — they never count as dirty state
        const realChanges = [...status.staged, ...status.unstaged, ...status.untracked].filter(
          (p) => !isGeneratedPath(p)
        )
        dirtyByWorktreeId[wt.id] = realChanges.length > 0
      })
  )
  return { entries: planCleanup(workspace, task, dirtyByWorktreeId) }
}

function canonicalCleanupPath(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return resolve(path)
  }
}

export async function cleanupTask(
  workspaceId: string,
  taskId: string,
  decisions: Record<string, CleanupDecision>,
  deleteBranches: boolean
): Promise<void> {
  const workspace = mustGetWorkspace(workspaceId)
  const task = mustGetTask(workspace, taskId)
  const { entries } = await cleanupPlan(workspaceId, taskId)
  validateCleanupDecisions(entries, decisions)

  const removedIds = new Set<string>()
  const deletedIds = new Set<string>()
  const detachedPaths = new Set(task.detachedWorktreePaths ?? [])
  const retainedPaths = new Set(workspace.tasks.flatMap((t) => t.detachedWorktreePaths ?? []))

  // nested layout: children live INSIDE the root worktree — delete the
  // deepest paths first so removing the root never rips a child out from
  // under git's worktree bookkeeping
  const ordered = [...entries].sort((a, b) => b.path.length - a.path.length)

  for (const entry of ordered) {
    const decision = decisions[entry.worktreeId] ?? entry.defaultAction
    const repo = mustGetRepo(workspace, entry.repoId)

    if (decision === 'skip') continue

    if (decision === 'detach') {
      removedIds.add(entry.worktreeId)
      detachedPaths.add(entry.path)
      retainedPaths.add(entry.path)
      continue
    }

    // a skipped/detached (or delete-failed) worktree still physically
    // inside this one would be destroyed with it — refuse the removal
    const parentPath = canonicalCleanupPath(entry.path)
    const nestedSurvivor = task.worktrees.find(
      (wt) =>
        wt.id !== entry.worktreeId &&
        !deletedIds.has(wt.id) &&
        canonicalCleanupPath(wt.path).startsWith(parentPath + sep)
    )
    const retainedSurvivor = [...retainedPaths].find(
      (path) => worktreePathExists(path) && canonicalCleanupPath(path).startsWith(parentPath + sep)
    )
    if (nestedSurvivor || retainedSurvivor) {
      update((draft) => {
        const wt = draft.workspaces
          .find((w) => w.id === workspaceId)
          ?.tasks.find((t) => t.id === taskId)
          ?.worktrees.find((x) => x.id === entry.worktreeId)
        if (wt) {
          const survivor = nestedSurvivor
            ? mustGetRepo(workspace, nestedSurvivor.repoId).name
            : retainedSurvivor
          wt.setupError = `not deleted: the ${survivor} worktree still lives inside this one`
        }
      })
      continue
    }

    // delete — dirty created worktrees only get here via explicit
    // confirmation. Always --force: the policy gate above is the safety
    // check, and even "clean" worktrees hold untracked generated files
    // that plain `git worktree remove` would refuse to discard.
    try {
      if (entry.setupState === 'ready' || worktreePathExists(entry.path)) {
        await removeWorktree(repo.path, entry.path, { force: true })
      }
      if (deleteBranches && entry.origin === 'created') {
        await deleteBranch(repo.path, entry.branch).catch(() => undefined)
      }
      removedIds.add(entry.worktreeId)
      deletedIds.add(entry.worktreeId)
    } catch (error) {
      update((draft) => {
        const wt = draft.workspaces
          .find((w) => w.id === workspaceId)
          ?.tasks.find((t) => t.id === taskId)
          ?.worktrees.find((x) => x.id === entry.worktreeId)
        if (wt) wt.setupError = `cleanup failed: ${error instanceof Error ? error.message : error}`
      })
    }
  }

  // failed-setup worktrees whose directory never materialized: drop records
  for (const wt of task.worktrees) {
    if (wt.setupState === 'failed' && !worktreePathExists(wt.path)) removedIds.add(wt.id)
  }

  update((draft) => {
    const ws = draft.workspaces.find((w) => w.id === workspaceId)
    const t = ws?.tasks.find((x) => x.id === taskId)
    if (!ws || !t) return
    t.worktrees = t.worktrees.filter((wt) => !removedIds.has(wt.id))
    t.detachedWorktreePaths = [...detachedPaths].filter(worktreePathExists)
    if (t.worktrees.length === 0) t.status = 'cleaned'
    t.effectiveRootPath = computeEffectiveRoot(ws, t)
    // a cleaned task can no longer be the working context
    if (t.status === 'cleaned') {
      if (draft.activeTaskId === t.id) draft.activeTaskId = undefined
      if (ws.lastTaskId === t.id) ws.lastTaskId = undefined
    }
  })

  // tidy the task directory ONLY if it is genuinely empty — detached
  // worktrees live inside it and must survive, so never rm recursively
  const taskDir = task.worktreeSetPath ?? taskWorktreeSetPath(workspace, task.slug)
  const remaining = mustGetTask(mustGetWorkspace(workspaceId), taskId)
  if (remaining.worktrees.length === 0) {
    await rmdir(taskDir).catch(() => undefined)
  }
  await refreshGitStatus(workspaceId)
}

/**
 * Where a repo's task worktree lives. When the root repo is in scope the
 * layout mirrors the monorepo: the root repo's worktree is the task folder's
 * spine and every other in-scope repo nests INSIDE it at its original
 * relative path — so docker-compose files, scripts and agents launched at
 * the task root see the exact topology of the primary checkout. Without the
 * root repo in scope there is nothing to nest into; worktrees stay flat
 * siblings under the task's configured set directory.
 */
export function taskWorktreePath(
  workspace: WorkspaceRoot,
  slug: string,
  repoId: string,
  inScopeRepoIds: string[]
): string {
  // Always computed from the workspace's configured root, never a task worktree.
  const taskDir = taskWorktreeSetPath(workspace, slug)
  const repo = mustGetRepo(workspace, repoId)
  const rootRepo = workspace.rootRepoId
    ? workspace.repos.find((r) => r.id === workspace.rootRepoId)
    : undefined
  if (rootRepo && repoId === rootRepo.id) return join(taskDir, rootRepo.name)
  if (rootRepo && inScopeRepoIds.includes(rootRepo.id) && repo.relPath !== '.') {
    return join(taskDir, rootRepo.name, repo.relPath)
  }
  return join(taskDir, repo.name)
}

function mustGetWorkspace(workspaceId: string): WorkspaceRoot {
  const workspace = getState().workspaces.find((w) => w.id === workspaceId)
  if (!workspace) throw new Error(`Unknown workspace: ${workspaceId}`)
  return workspace
}

function mustGetRepo(workspace: WorkspaceRoot, repoId: string): WorkspaceRoot['repos'][number] {
  const repo = workspace.repos.find((r) => r.id === repoId)
  if (!repo) throw new Error(`Unknown repo: ${repoId}`)
  return repo
}

function mustGetTask(workspace: WorkspaceRoot, taskId: string): TaskRecord {
  const task = workspace.tasks.find((t) => t.id === taskId)
  if (!task) throw new Error(`Unknown task: ${taskId}`)
  return task
}

function mustGetWorktree(workspaceId: string, taskId: string, worktreeId: string): WorktreeRecord {
  const worktree = mustGetTask(mustGetWorkspace(workspaceId), taskId).worktrees.find(
    (wt) => wt.id === worktreeId
  )
  if (!worktree) throw new Error(`Unknown worktree: ${worktreeId}`)
  return worktree
}
