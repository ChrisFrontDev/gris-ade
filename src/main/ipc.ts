import { BrowserWindow, dialog, ipcMain, shell } from 'electron'
import {
  copyEntry,
  createEntry,
  deleteEntry,
  listDir,
  readFileForEditor,
  renameEntry,
  searchFiles,
  writeFileFromEditor
} from './workspace/files'
import type { ActionName, ActionReq, ActionRes } from '@shared/ipc'
import { agentSessionScope } from '@shared/agentScope'
import { getState, update } from './store'
import { createPty, disposePty, resizePty, scopedPtyLabel, writePty } from './terminal/pty'
import {
  addWorkspace,
  refreshWorkspace,
  setWorktreesRootPath,
  registerRepo,
  resolveDuplicate,
  setRepoRole,
  unregisterRepo,
  useRecommendedWorktreesRootPath
} from './workspace/registry'
import { approveAndRun, listBlockedOps } from './agents/approvals'
import {
  agentCheckpointFileVersions,
  listAgentCheckpointDiffs
} from './agents/checkpoint'
import { findAgentSession, listSessionHistory, readTranscript } from './agents/history'
import { refreshPendingOps } from './agents/pendingOps'
import { spawnAgent } from './agents/spawn'
import { resolveTargets, runScoped } from './commands/runner'
import { checkoutBranch, createBranch, listBranches } from './git/branches'
import { listContextDiffs } from './git/contextDiff'
import { fileDiffVersions, fileVersions } from './git/diff'
import { generateCommitMessage } from './git/generateMessage'
import { commitFileVersions, commitFiles, listCommits } from './git/log'
import { resolveCheckout } from './git/scope'
import { commit, discardPaths, stagePaths, unstagePaths } from './git/stage'
import { getRepoStatus } from './git/status'
import { fetchRemote, pullRemote, pushRemote, remoteInfo } from './git/sync'
import { refreshGitStatus } from './workspace/registry'
import { openInApp } from './os/openIn'
import { excludeWorktreesRoot } from './tasks/effectiveRoot'
import { refreshUsage } from './usage/poller'
import {
  cleanupPlan,
  cleanupTask,
  createTask,
  planTask,
  renameWorktreeBranch,
  retryWorktree,
  setTaskBoardColumn,
  setWorktreeBaseRef
} from './tasks/tasks'
import {
  movePrimarySessionToTask,
  planPrimarySessionMove
} from './tasks/promotePrimary'
import { setActiveContext, setStartupContext, togglePrimaryLastContext } from './tasks/context'
import {
  confirmTaskDelivery,
  planTaskFinish,
  verifyTaskDelivery
} from './tasks/delivery'

/** Typed wrapper so every handler is checked against the Actions contract. */
function handle<K extends ActionName>(
  channel: K,
  handler: (req: ActionReq<K>) => ActionRes<K> | Promise<ActionRes<K>>
): void {
  ipcMain.handle(channel, (_event, payload) => handler(payload as ActionReq<K>))
}

export function registerIpcHandlers(): void {
  handle('app:getState', () => getState())
  handle('usage:refresh', () => refreshUsage())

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
        if (draft.activeWorkspaceId !== workspaceId) draft.activeTaskId = undefined
        draft.activeWorkspaceId = workspaceId
      }
    })
  })
  handle('workspace:setStartupContext', ({ workspaceId, startupContext }) =>
    setStartupContext(workspaceId, startupContext)
  )
  handle('workspace:chooseWorktreesRoot', async ({ workspaceId }) => {
    const workspace = getState().workspaces.find((candidate) => candidate.id === workspaceId)
    if (!workspace) throw new Error(`Unknown workspace: ${workspaceId}`)
    const win = BrowserWindow.getAllWindows()[0]
    const options = {
      defaultPath: workspace.worktreesRootPath,
      properties: ['openDirectory', 'createDirectory'] as Array<'openDirectory' | 'createDirectory'>
    }
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    const path = result.filePaths[0]
    if (result.canceled || !path) return null
    return { path: await setWorktreesRootPath(workspaceId, path) }
  })
  handle('workspace:useRecommendedWorktreesRoot', async ({ workspaceId }) => ({
    path: await useRecommendedWorktreesRootPath(workspaceId)
  }))
  handle('task:setActive', ({ workspaceId, taskId }) => setActiveContext(workspaceId, taskId))
  handle('task:togglePrimaryLast', ({ workspaceId }) => togglePrimaryLastContext(workspaceId))
  handle('workspace:refresh', ({ workspaceId }) => refreshWorkspace(workspaceId))
  handle('workspace:remove', ({ workspaceId }) => {
    update((draft) => {
      const ws = draft.workspaces.find((w) => w.id === workspaceId)
      draft.workspaces = draft.workspaces.filter((w) => w.id !== workspaceId)
      if (ws) for (const repo of ws.repos) delete draft.gitStatus[repo.id]
      if (ws?.tasks.some((t) => t.id === draft.activeTaskId)) draft.activeTaskId = undefined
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
  handle('task:finishPlan', ({ workspaceId, taskId }) => planTaskFinish(workspaceId, taskId))
  handle('task:verifyDelivery', ({ workspaceId, taskId }) =>
    verifyTaskDelivery(workspaceId, taskId)
  )
  handle('task:confirmDelivery', ({ workspaceId, taskId }) =>
    confirmTaskDelivery(workspaceId, taskId)
  )
  handle('task:setBoardColumn', ({ workspaceId, taskId, column }) =>
    setTaskBoardColumn(workspaceId, taskId, column)
  )
  handle('task:excludeWorktreesRoot', ({ workspaceId, mode }) => {
    const workspace = getState().workspaces.find((w) => w.id === workspaceId)
    if (!workspace) throw new Error(`Unknown workspace: ${workspaceId}`)
    return excludeWorktreesRoot(workspace, mode)
  })

  handle('worktree:renameBranch', ({ workspaceId, taskId, worktreeId, branch }) =>
    renameWorktreeBranch(workspaceId, taskId, worktreeId, branch)
  )
  handle('worktree:setBaseRef', ({ workspaceId, taskId, worktreeId, baseRef }) =>
    setWorktreeBaseRef(workspaceId, taskId, worktreeId, baseRef)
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
    // context is explicit: no taskId = the primary checkout, never a task worktree
    const task = taskId ? workspace.tasks.find((t) => t.id === taskId) : undefined
    const [resolved] = resolveTargets(
      workspace,
      repoId ? { kind: 'repo', repoId } : { kind: 'workspace-root' },
      task
    )
    const repo = repoId ? workspace.repos.find((r) => r.id === repoId) : undefined
    const { id } = createPty({ cwd: resolved.cwd })
    return { id, cwd: resolved.cwd, label: scopedPtyLabel(workspace, repo) }
  })

  handle('agent:spawn', ({ workspaceId, scope, repoId, agent, resumeSessionId }) => {
    const workspace = getState().workspaces.find((w) => w.id === workspaceId)
    if (!workspace) throw new Error(`Unknown workspace: ${workspaceId}`)
    return spawnAgent(workspace, scope, repoId, agent, resumeSessionId)
  })
  handle('agent:sessionHistory', async ({ limit }) => ({
    sessions: await listSessionHistory(limit ?? 100)
  }))
  handle('agent:sessionTranscript', ({ id }) => readTranscript(id))
  handle('agent:moveToWorktreePlan', ({ sessionId, slug }) =>
    planPrimarySessionMove(sessionId, slug)
  )
  handle('agent:moveToWorktree', ({ sessionId, title, slug }) =>
    movePrimarySessionToTask(sessionId, title, slug)
  )
  handle('agent:blockedOps', async ({ workspaceId, scope }) => ({
    ops: await listBlockedOps(workspaceId, scope)
  }))
  handle('agent:approveRemote', async ({ workspaceId, scope, op }) => {
    const workspace = getState().workspaces.find((w) => w.id === workspaceId)
    if (!workspace) throw new Error(`Unknown workspace: ${workspaceId}`)
    const result = await approveAndRun(workspace, scope, op)
    await refreshPendingOps()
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
  handle('os:openIn', ({ path, appName }) => openInApp(path, appName))
  handle('os:setOpenTargets', ({ targets }) => {
    // settings, not live state — sanitize and cap rather than trust the renderer
    const clean = targets
      .filter((t) => t.id && t.label.trim() !== '' && t.appName.trim() !== '')
      .map((t) => ({ id: t.id, label: t.label.trim(), appName: t.appName.trim() }))
      .slice(0, 20)
    update((draft) => {
      draft.openTargets = clean
    })
  })
  handle('fs:read', ({ path }) => readFileForEditor(path))
  handle('fs:write', ({ path, content }) =>
    writeFileFromEditor(getState().workspaces, path, content)
  )
  handle('fs:create', ({ workspaceId, parentPath, name, kind }) => {
    const workspace = getState().workspaces.find((w) => w.id === workspaceId)
    if (!workspace) throw new Error(`Unknown workspace: ${workspaceId}`)
    return createEntry([workspace], parentPath, name, kind)
  })
  handle('fs:rename', ({ workspaceId, path, name }) => {
    const workspace = getState().workspaces.find((w) => w.id === workspaceId)
    if (!workspace) throw new Error(`Unknown workspace: ${workspaceId}`)
    return renameEntry(workspace, path, name)
  })
  handle('fs:delete', ({ workspaceId, path }) => {
    const workspace = getState().workspaces.find((w) => w.id === workspaceId)
    if (!workspace) throw new Error(`Unknown workspace: ${workspaceId}`)
    return deleteEntry(workspace, path)
  })
  handle(
    'fs:copy',
    ({ sourceWorkspaceId, sourcePath, destinationWorkspaceId, parentPath }) => {
      const sourceWorkspace = getState().workspaces.find((w) => w.id === sourceWorkspaceId)
      if (!sourceWorkspace) throw new Error(`Unknown workspace: ${sourceWorkspaceId}`)
      const destinationWorkspace = getState().workspaces.find(
        (w) => w.id === destinationWorkspaceId
      )
      if (!destinationWorkspace) throw new Error(`Unknown workspace: ${destinationWorkspaceId}`)
      return copyEntry(sourceWorkspace, destinationWorkspace, sourcePath, parentPath)
    }
  )
  handle('fs:search', ({ workspaceId, query }) => {
    const workspace = getState().workspaces.find((w) => w.id === workspaceId)
    if (!workspace) throw new Error(`Unknown workspace: ${workspaceId}`)
    return searchFiles(workspace, query).then((results) => ({ results }))
  })

  handle('diff:context', async ({ workspaceId, scope, baseOverrides }) => {
    const workspace = getState().workspaces.find((w) => w.id === workspaceId)
    if (!workspace) throw new Error(`Unknown workspace: ${workspaceId}`)
    return { repos: await listContextDiffs(workspace, scope, baseOverrides) }
  })
  handle('diff:agent', async ({ sessionId }) => {
    const session = await findAgentSession(sessionId)
    if (!session) throw new Error(`Unknown agent session: ${sessionId}`)
    const workspace = getState().workspaces.find((candidate) => candidate.id === session.workspaceId)
    if (!workspace) throw new Error(`Unknown workspace: ${session.workspaceId}`)
    return {
      workspaceId: workspace.id,
      scope: agentSessionScope(session),
      repos: await listAgentCheckpointDiffs(session, workspace)
    }
  })
  handle('diff:agentFile', async ({ sessionId, target, path }) => {
    const session = await findAgentSession(sessionId)
    if (!session) throw new Error(`Unknown agent session: ${sessionId}`)
    const workspace = getState().workspaces.find((candidate) => candidate.id === session.workspaceId)
    if (!workspace) throw new Error(`Unknown workspace: ${session.workspaceId}`)
    return agentCheckpointFileVersions(session, workspace, target, path)
  })
  handle('diff:file', async ({ target, path, baseRef }) => {
    const { dir } = resolveCheckout(target)
    return fileVersions(dir, baseRef, path)
  })

  // --- interactive git (user-initiated; audited via the onGitCall bridge) ---

  handle('git:status', async (target) => {
    const { dir, worktree } = resolveCheckout(target)
    const [status, remote] = await Promise.all([
      getRepoStatus(worktree ? worktree.id : target.repoId, dir),
      remoteInfo(dir)
    ])
    return { status, remote: remote.remote }
  })
  handle('git:stage', async ({ paths, ...target }) => {
    const { dir } = resolveCheckout(target)
    await stagePaths(dir, paths)
    await refreshGitStatus(target.workspaceId)
  })
  handle('git:unstage', async ({ paths, ...target }) => {
    const { dir } = resolveCheckout(target)
    await unstagePaths(dir, paths)
    await refreshGitStatus(target.workspaceId)
  })
  handle('git:discard', async ({ paths, ...target }) => {
    const { dir } = resolveCheckout(target)
    await discardPaths(dir, paths)
    await refreshGitStatus(target.workspaceId)
  })
  handle('git:commit', async ({ message, amend, ...target }) => {
    const { dir } = resolveCheckout(target)
    const result = await commit(dir, message, { amend })
    await refreshGitStatus(target.workspaceId)
    return result
  })
  handle('git:generateCommitMessage', async (target) => {
    const { dir } = resolveCheckout(target)
    return { message: await generateCommitMessage(dir) }
  })
  handle('git:branches', async ({ includeRemotes, ...target }) => {
    const { dir } = resolveCheckout(target)
    return { branches: await listBranches(dir, { includeRemotes }) }
  })
  handle('git:createBranch', async ({ name, from, checkout, ...target }) => {
    const { dir } = resolveCheckout(target)
    await createBranch(dir, name, from, checkout)
    await refreshGitStatus(target.workspaceId)
  })
  handle('git:checkout', async ({ ref, ...target }) => {
    const { dir } = resolveCheckout(target)
    await checkoutBranch(dir, ref)
    await refreshGitStatus(target.workspaceId)
  })
  handle('git:fetch', async (target) => {
    const { dir } = resolveCheckout(target)
    const result = await fetchRemote(dir)
    await refreshGitStatus(target.workspaceId)
    return result
  })
  handle('git:pull', async ({ ffOnly, fromBranch, ...target }) => {
    const { dir } = resolveCheckout(target)
    const result = await pullRemote(dir, { ffOnly, fromBranch })
    await refreshGitStatus(target.workspaceId)
    return result
  })
  handle('git:push', async ({ setUpstream, ...target }) => {
    const { dir, worktree } = resolveCheckout(target)
    let result
    if (setUpstream) {
      const status = await getRepoStatus(worktree ? worktree.id : target.repoId, dir)
      if (!status.branch) {
        result = { ok: false as const, code: 'OTHER' as const, message: 'Cannot push a detached HEAD' }
      } else {
        result = await pushRemote(dir, { setUpstream: true, branch: status.branch })
      }
    } else {
      result = await pushRemote(dir)
    }
    await refreshGitStatus(target.workspaceId)
    return result
  })
  handle('git:log', async ({ limit, skip, ...target }) => {
    const { dir } = resolveCheckout(target)
    return { commits: await listCommits(dir, { limit, skip }) }
  })
  handle('git:commitFiles', async ({ sha, ...target }) => {
    const { dir } = resolveCheckout(target)
    return { files: await commitFiles(dir, sha) }
  })
  handle('git:commitFile', async ({ sha, path, ...target }) => {
    const { dir } = resolveCheckout(target)
    return commitFileVersions(dir, sha, path)
  })
  handle('git:fileDiff', async ({ path, staged, ...target }) => {
    const { dir } = resolveCheckout(target)
    return fileDiffVersions(dir, path, staged ?? false)
  })
  handle('git:refreshStatus', async ({ workspaceId }) => {
    const ids = workspaceId ? [workspaceId] : getState().workspaces.map((w) => w.id)
    await Promise.allSettled(ids.map((id) => refreshGitStatus(id)))
  })

  handle('pty:create', (req) => createPty(req))
  handle('pty:write', ({ id, data }) => writePty(id, data))
  handle('pty:resize', ({ id, cols, rows }) => resizePty(id, cols, rows))
  handle('pty:dispose', ({ id }) => disposePty(id))
}
