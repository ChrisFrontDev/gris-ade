import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { basename, join, relative } from 'node:path'
import type {
  CommandProfile,
  RepoRole,
  RepositoryRecord,
  WorkspaceRoot
} from '@shared/types'
import { getRemoteUrl, isGitRepo } from '../git/exec'
import { getRepoStatus } from '../git/status'
import { getState, update } from '../store'
import { DEFAULT_BASE_BRANCH, readWorkspaceConfig } from './config'
import { discoverRepos } from './discovery'
import {
  recommendedWorktreesRootPath,
  resolveConfiguredWorktreesRootPath,
  validateWorktreesRootPath
} from './worktreeLocation'

/**
 * Workspace and repository registration. Discovery fills suggestion lists;
 * only the explicit register actions here turn a detected repo into a
 * RepositoryRecord the rest of the app may touch.
 */

export async function addWorkspace(path: string): Promise<string> {
  const existing = getState().workspaces.find((w) => w.path === path)
  if (existing) {
    update((draft) => {
      draft.activeWorkspaceId = existing.id
    })
    return existing.id
  }

  const config = await readWorkspaceConfig(path)
  const worktreesRootPath = resolveConfiguredWorktreesRootPath(path, config?.worktreesDir)
  const discovery = await discoverRepos(path, worktreesRootPath)

  const workspace: WorkspaceRoot = {
    id: randomUUID(),
    path,
    name: config?.name ?? basename(path),
    worktreesRootPath,
    repos: [],
    tasks: [],
    detectedUnregistered: discovery.detected,
    duplicateGroups: discovery.duplicateGroups
  }

  update((draft) => {
    draft.workspaces.push(workspace)
    draft.activeWorkspaceId = workspace.id
  })
  return workspace.id
}

export async function refreshWorkspace(workspaceId: string): Promise<void> {
  const workspace = mustGetWorkspace(workspaceId)
  const discovery = await discoverRepos(workspace.path, workspace.worktreesRootPath)
  const registeredPaths = new Set(workspace.repos.map((r) => r.path))
  const detected = discovery.detected.filter((d) => !registeredPaths.has(d.path))

  update((draft) => {
    const ws = draft.workspaces.find((w) => w.id === workspaceId)
    if (!ws) return
    ws.detectedUnregistered = detected
    ws.duplicateGroups = discovery.duplicateGroups.map((group) => {
      const previous = ws.duplicateGroups.find((g) => g.key === group.key)
      return previous?.resolution ? { ...group, resolution: previous.resolution } : group
    })
  })
  await refreshGitStatus(workspaceId)
}

/** Change only the parent used by future tasks; existing task paths stay recorded in-place. */
export async function setWorktreesRootPath(
  workspaceId: string,
  candidatePath: string
): Promise<string> {
  const workspace = mustGetWorkspace(workspaceId)
  const validated = await validateWorktreesRootPath(workspace, candidatePath)
  update((draft) => {
    const ws = draft.workspaces.find((candidate) => candidate.id === workspaceId)
    if (ws) ws.worktreesRootPath = validated.rootPath
  })
  return validated.rootPath
}

export async function useRecommendedWorktreesRootPath(workspaceId: string): Promise<string> {
  const workspace = mustGetWorkspace(workspaceId)
  return setWorktreesRootPath(workspaceId, recommendedWorktreesRootPath(workspace.path))
}

export async function registerRepo(
  workspaceId: string,
  path: string,
  role?: RepoRole
): Promise<string> {
  const workspace = mustGetWorkspace(workspaceId)
  if (workspace.repos.some((r) => r.path === path)) {
    throw new Error(`Repo already registered: ${path}`)
  }
  if (!(await isGitRepo(path))) {
    throw new Error(`Not a git repository: ${path}`)
  }

  const isRoot = path === workspace.path
  const name = isRoot ? workspace.name : basename(path)
  const configEntry = (await readWorkspaceConfig(workspace.path))?.projects.find(
    (p) => p.name === name
  )

  const repo: RepositoryRecord = {
    id: randomUUID(),
    name,
    path,
    relPath: isRoot ? '.' : relative(workspace.path, path),
    remoteUrl: await getRemoteUrl(path),
    role: role ?? (isRoot ? 'root' : 'other'),
    baseBranch: configEntry?.baseBranch ?? DEFAULT_BASE_BRANCH,
    commandProfile: await sniffCommandProfile(path),
    registeredAt: new Date().toISOString()
  }

  update((draft) => {
    const ws = draft.workspaces.find((w) => w.id === workspaceId)
    if (!ws) return
    ws.repos.push(repo)
    if (isRoot) ws.rootRepoId = repo.id
    ws.detectedUnregistered = ws.detectedUnregistered.filter((d) => d.path !== path)
  })

  await refreshGitStatus(workspaceId)
  return repo.id
}

export function unregisterRepo(workspaceId: string, repoId: string): void {
  update((draft) => {
    const ws = draft.workspaces.find((w) => w.id === workspaceId)
    if (!ws) return
    const repo = ws.repos.find((r) => r.id === repoId)
    if (!repo) return
    const hasWorktrees = ws.tasks.some((t) =>
      t.worktrees.some((wt) => wt.repoId === repoId && t.status === 'active')
    )
    if (hasWorktrees) {
      throw new Error('Repo has active task worktrees; clean them up before unregistering.')
    }
    ws.repos = ws.repos.filter((r) => r.id !== repoId)
    if (ws.rootRepoId === repoId) ws.rootRepoId = undefined
    delete draft.gitStatus[repoId]
  })
}

export function setRepoRole(workspaceId: string, repoId: string, role: RepoRole): void {
  update((draft) => {
    const repo = draft.workspaces
      .find((w) => w.id === workspaceId)
      ?.repos.find((r) => r.id === repoId)
    if (repo) repo.role = role
  })
}

export function resolveDuplicate(workspaceId: string, key: string, chosenPaths: string[]): void {
  update((draft) => {
    const group = draft.workspaces
      .find((w) => w.id === workspaceId)
      ?.duplicateGroups.find((g) => g.key === key)
    if (group) group.resolution = { chosenPaths }
  })
}

export async function refreshGitStatus(workspaceId: string): Promise<void> {
  const workspace = mustGetWorkspace(workspaceId)
  // ready worktrees of active tasks get their own live status, keyed by worktree id
  const readyWorktrees = workspace.tasks
    .filter((t) => t.status === 'active')
    .flatMap((t) => t.worktrees.filter((wt) => wt.setupState === 'ready'))

  // Progressive per-repo updates: each result broadcasts as it lands, so fast
  // repos render immediately instead of waiting for the slowest one. Failures
  // are recorded in gitStatusErrors and any stale entry is dropped — a failed
  // refresh must never read as 'loading…' or as fresh state.
  const track = async (
    id: string,
    path: string,
    map: 'gitStatus' | 'worktreeGitStatus'
  ): Promise<void> => {
    try {
      const status = await getRepoStatus(id, path)
      update((draft) => {
        draft[map][id] = status
        delete draft.gitStatusErrors[id]
      })
    } catch (e) {
      update((draft) => {
        delete draft[map][id]
        draft.gitStatusErrors[id] = e instanceof Error ? e.message : String(e)
      })
    }
  }

  await Promise.allSettled([
    ...workspace.repos.map((repo) => track(repo.id, repo.path, 'gitStatus')),
    ...readyWorktrees.map((wt) => track(wt.id, wt.path, 'worktreeGitStatus'))
  ])

  update((draft) => {
    // drop stale entries for THIS workspace's worktrees only (the map is global)
    const liveIds = new Set(readyWorktrees.map((wt) => wt.id))
    const workspaceIds = new Set(workspace.tasks.flatMap((t) => t.worktrees.map((wt) => wt.id)))
    for (const id of Object.keys(draft.worktreeGitStatus)) {
      if (workspaceIds.has(id) && !liveIds.has(id)) delete draft.worktreeGitStatus[id]
    }
    // prune errors for worktrees that no longer exist at all
    for (const id of Object.keys(draft.gitStatusErrors)) {
      if (workspaceIds.has(id) && !liveIds.has(id)) delete draft.gitStatusErrors[id]
    }
  })
}

function mustGetWorkspace(workspaceId: string): WorkspaceRoot {
  const workspace = getState().workspaces.find((w) => w.id === workspaceId)
  if (!workspace) throw new Error(`Unknown workspace: ${workspaceId}`)
  return workspace
}

/**
 * Seed a draft CommandProfile from the repo's package.json scripts.
 * Marked draft:true — the user confirms before agents rely on it.
 */
async function sniffCommandProfile(repoPath: string): Promise<CommandProfile> {
  const profile: CommandProfile = {
    cwdMode: 'worktree',
    env: {},
    commands: {},
    initSubmodules: false,
    draft: true
  }
  try {
    const pkg = JSON.parse(await readFile(join(repoPath, 'package.json'), 'utf8')) as {
      scripts?: Record<string, string>
    }
    const scripts = pkg.scripts ?? {}
    profile.commands.setup = 'npm install'
    if (scripts.build) profile.commands.build = 'npm run build'
    if (scripts.test) profile.commands.test = 'npm test'
    if (scripts.lint) profile.commands.lint = 'npm run lint'
    if (scripts.dev) profile.commands.dev = 'npm run dev'
  } catch {
    /* no package.json — leave the profile empty for the user to fill in */
  }
  return profile
}
