import { BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { listDir, readFileForEditor, searchFiles, writeFileFromEditor } from './workspace/files'
import type { ActionName, ActionReq, ActionRes } from '@shared/ipc'
import { getState, update } from './store'
import { createPty, disposePty, resizePty, writePty } from './terminal/pty'
import {
  addWorkspace,
  refreshWorkspace,
  registerRepo,
  resolveDuplicate,
  setRepoRole,
  unregisterRepo
} from './workspace/registry'
import { approveAndRun, listBlockedOps } from './agents/approvals'
import { spawnAgent } from './agents/spawn'
import { resolveTargets, runScoped } from './commands/runner'
import { fileVersions, listChangedFiles } from './git/diff'
import { runGit } from './git/exec'
import { excludeWorktreesDir } from './tasks/effectiveRoot'
import {
  cleanupPlan,
  cleanupTask,
  createTask,
  planTask,
  renameWorktreeBranch,
  retryWorktree
} from './tasks/tasks'

/** Typed wrapper so every handler is checked against the Actions contract. */
function handle<K extends ActionName>(
  channel: K,
  handler: (req: ActionReq<K>) => ActionRes<K> | Promise<ActionRes<K>>
): void {
  ipcMain.handle(channel, (_event, payload) => handler(payload as ActionReq<K>))
}

export function registerIpcHandlers(): void {
  handle('app:getState', () => getState())

  handle('workspace:pickAndAdd', async () => {
    const win = BrowserWindow.getAllWindows()[0]
    const result = win
      ? await dialog.showOpenDialog(win, { properties: ['openDirectory'] })
      : await dialog.showOpenDialog({ properties: ['openDirectory'] })
    const path = result.filePaths[0]
    if (result.canceled || !path) return null
    return { workspaceId: await addWorkspace(path) }
  })
  handle('workspace:add', async ({ path }) => ({ workspaceId: await addWorkspace(path) }))
  handle('workspace:setActive', ({ workspaceId }) => {
    update((draft) => {
      if (draft.workspaces.some((w) => w.id === workspaceId)) {
        draft.activeWorkspaceId = workspaceId
      }
    })
  })
  handle('workspace:refresh', ({ workspaceId }) => refreshWorkspace(workspaceId))
  handle('workspace:remove', ({ workspaceId }) => {
    update((draft) => {
      const ws = draft.workspaces.find((w) => w.id === workspaceId)
      draft.workspaces = draft.workspaces.filter((w) => w.id !== workspaceId)
      if (ws) for (const repo of ws.repos) delete draft.gitStatus[repo.id]
      if (draft.activeWorkspaceId === workspaceId) {
        draft.activeWorkspaceId = draft.workspaces[0]?.id
      }
    })
  })

  handle('repo:register', async ({ workspaceId, path, role }) => ({
    repoId: await registerRepo(workspaceId, path, role)
  }))
  handle('repo:unregister', ({ workspaceId, repoId }) => unregisterRepo(workspaceId, repoId))
  handle('repo:setRole', ({ workspaceId, repoId, role }) => setRepoRole(workspaceId, repoId, role))
  handle('repo:resolveDuplicate', ({ workspaceId, key, chosenPaths }) =>
    resolveDuplicate(workspaceId, key, chosenPaths)
  )

  handle('task:plan', ({ workspaceId, slug, repoIds }) => planTask(workspaceId, slug, repoIds))
  handle('task:create', async ({ workspaceId, title, slug, specs }) => ({
    taskId: await createTask(workspaceId, title, slug, specs)
  }))
  handle('task:retryWorktree', ({ workspaceId, taskId, worktreeId, spec }) =>
    retryWorktree(workspaceId, taskId, worktreeId, spec)
  )
  handle('task:cleanupPlan', ({ workspaceId, taskId }) => cleanupPlan(workspaceId, taskId))
  handle('task:cleanup', ({ workspaceId, taskId, decisions, deleteBranches }) =>
    cleanupTask(workspaceId, taskId, decisions, deleteBranches)
  )
  handle('task:excludeWorktreesDir', ({ workspaceId, mode }) => {
    const workspace = getState().workspaces.find((w) => w.id === workspaceId)
    if (!workspace) throw new Error(`Unknown workspace: ${workspaceId}`)
    return excludeWorktreesDir(workspace, mode)
  })

  handle('worktree:renameBranch', ({ workspaceId, taskId, worktreeId, branch }) =>
    renameWorktreeBranch(workspaceId, taskId, worktreeId, branch)
  )

  handle('command:run', async ({ workspaceId, target, command, kind, taskId }) => ({
    results: await runScoped(workspaceId, target, command, kind, taskId)
  }))
  handle('profile:update', ({ workspaceId, repoId, profile }) => {
    update((draft) => {
      const repo = draft.workspaces
        .find((w) => w.id === workspaceId)
        ?.repos.find((r) => r.id === repoId)
      if (repo) repo.commandProfile = profile
    })
  })
  handle('pty:openScoped', ({ workspaceId, repoId, taskId }) => {
    const workspace = getState().workspaces.find((w) => w.id === workspaceId)
    if (!workspace) throw new Error(`Unknown workspace: ${workspaceId}`)
    const task =
      (taskId ? workspace.tasks.find((t) => t.id === taskId) : undefined) ??
      [...workspace.tasks].reverse().find((t) => t.status === 'active')
    const [resolved] = resolveTargets(
      workspace,
      repoId ? { kind: 'repo', repoId } : { kind: 'workspace-root' },
      task
    )
    const repo = repoId ? workspace.repos.find((r) => r.id === repoId) : undefined
    const { id } = createPty({ cwd: resolved.cwd })
    return { id, cwd: resolved.cwd, label: repo ? repo.name : 'root' }
  })

  handle('agent:spawn', ({ workspaceId, taskId, repoId, agent }) => {
    const workspace = getState().workspaces.find((w) => w.id === workspaceId)
    if (!workspace) throw new Error(`Unknown workspace: ${workspaceId}`)
    return spawnAgent(workspace, taskId, repoId, agent)
  })
  handle('agent:blockedOps', async ({ taskId }) => ({ ops: await listBlockedOps(taskId) }))
  handle('agent:approveRemote', async ({ workspaceId, taskId, op }) => {
    const workspace = getState().workspaces.find((w) => w.id === workspaceId)
    if (!workspace) throw new Error(`Unknown workspace: ${workspaceId}`)
    const result = await approveAndRun(workspace, taskId, op)
    return { exitCode: result.exitCode }
  })

  handle('fs:list', async ({ workspaceId, path }) => {
    const workspace = getState().workspaces.find((w) => w.id === workspaceId)
    if (!workspace) throw new Error(`Unknown workspace: ${workspaceId}`)
    return { entries: await listDir(workspace, path) }
  })
  handle('fs:reveal', ({ path }) => {
    shell.showItemInFolder(path)
  })
  handle('fs:read', ({ path }) => readFileForEditor(path))
  handle('fs:write', ({ path, content }) =>
    writeFileFromEditor(getState().workspaces, path, content)
  )
  handle('fs:search', ({ workspaceId, query }) => {
    const workspace = getState().workspaces.find((w) => w.id === workspaceId)
    if (!workspace) throw new Error(`Unknown workspace: ${workspaceId}`)
    return searchFiles(workspace, query).then((results) => ({ results }))
  })

  handle('diff:task', async ({ workspaceId, taskId, baseOverrides }) => {
    const workspace = getState().workspaces.find((w) => w.id === workspaceId)
    if (!workspace) throw new Error(`Unknown workspace: ${workspaceId}`)
    const task = workspace.tasks.find((t) => t.id === taskId)
    if (!task) throw new Error(`Unknown task: ${taskId}`)

    const ready = task.worktrees.filter((wt) => wt.setupState === 'ready')
    const settled = await Promise.allSettled(
      ready.map(async (wt) => {
        const repo = workspace.repos.find((r) => r.id === wt.repoId)
        // precedence: explicit view override → the worktree's own base ref →
        // repo default (covers records persisted before baseRef existed)
        const base = baseOverrides?.[wt.id] ?? wt.baseRef ?? repo?.baseBranch ?? 'main'
        if (baseOverrides?.[wt.id]) {
          const check = await runGit(wt.path, ['rev-parse', '--verify', `${base}^{commit}`], {
            allowFail: true
          })
          if (check.code !== 0) {
            throw new Error(`Unknown ref '${base}' in ${repo?.name ?? wt.repoId}`)
          }
        }
        return {
          repoId: wt.repoId,
          repoName: repo?.name ?? wt.repoId,
          worktreeId: wt.id,
          files: await listChangedFiles(wt.path, base)
        }
      })
    )
    return {
      repos: settled.flatMap((s) => (s.status === 'fulfilled' ? [s.value] : []))
    }
  })
  handle('diff:file', async ({ workspaceId, taskId, worktreeId, path, baseRef }) => {
    const workspace = getState().workspaces.find((w) => w.id === workspaceId)
    const task = workspace?.tasks.find((t) => t.id === taskId)
    const worktree = task?.worktrees.find((wt) => wt.id === worktreeId)
    if (!workspace || !task || !worktree) throw new Error('Unknown diff target')
    const repo = workspace.repos.find((r) => r.id === worktree.repoId)
    const base = baseRef ?? worktree.baseRef ?? repo?.baseBranch ?? 'main'
    return fileVersions(worktree.path, base, path)
  })

  handle('pty:create', (req) => createPty(req))
  handle('pty:write', ({ id, data }) => writePty(id, data))
  handle('pty:resize', ({ id, cols, rows }) => resizePty(id, cols, rows))
  handle('pty:dispose', ({ id }) => disposePty(id))
}
