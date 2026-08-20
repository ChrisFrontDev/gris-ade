import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  captureAgentCheckpoint,
  listAgentCheckpointDiffs,
  persistAgentCheckpoint
} from '../../src/main/agents/checkpoint'
import { findAgentSession } from '../../src/main/agents/history'
import { getState, replaceState } from '../../src/main/store'
import { addWorkspace, registerRepo } from '../../src/main/workspace/registry'
import {
  movePrimarySessionToTask,
  planPrimarySessionMove
} from '../../src/main/tasks/promotePrimary'
import type { AgentSessionRecord, WorkspaceRoot } from '../../src/shared/types'
import { INITIAL_APP_STATE } from '../../src/shared/types'
import { git, makeMonuLikeWorkspace, type MonuLikeFixture } from '../fixtures/makeFixture'

describe('move Primary agent to worktree', () => {
  const fixtures: MonuLikeFixture[] = []

  afterEach(async () => {
    await Promise.all(fixtures.splice(0).map((fixture) => fixture.cleanup()))
  })

  it('returns clean Primary to base, creates the task worktree, and relocates resume/review', async () => {
    const { fixture, workspace, repoPath } = await setup(fixtures)
    await git(repoPath, 'switch', '-c', 'feature/promote-me')
    const session = await checkpointedSession(workspace, repoPath)
    await writeFile(join(repoPath, 'agent.ts'), 'export const moved = true\n')
    await git(repoPath, 'add', 'agent.ts')
    await git(repoPath, 'commit', '-m', 'agent work')

    const plan = await planPrimarySessionMove(session.id)
    expect(plan).toMatchObject({
      eligible: true,
      suggestedSlug: 'feature-promote-me',
      repos: [
        {
          repoId: 'repo-a',
          branch: 'feature/promote-me',
          baseBranch: 'main'
        }
      ]
    })

    const result = await movePrimarySessionToTask(
      session.id,
      'Promoted agent work',
      plan.suggestedSlug
    )
    const currentWorkspace = getState().workspaces.find((item) => item.id === workspace.id)!
    const task = currentWorkspace.tasks.find((item) => item.id === result.taskId)!
    const worktree = task.worktrees[0]

    expect((await git(repoPath, 'branch', '--show-current')).trim()).toBe('main')
    expect((await git(worktree.path, 'branch', '--show-current')).trim()).toBe(
      'feature/promote-me'
    )
    expect(await git(worktree.path, 'status', '--porcelain')).toBe('')
    expect(task).toMatchObject({
      title: 'Promoted agent work',
      slug: 'feature-promote-me',
      status: 'active',
      repoScopes: { 'repo-a': 'in-scope' }
    })
    expect(getState().activeTaskId).toBe(task.id)

    const relocated = await findAgentSession(session.id)
    expect(relocated).toMatchObject({
      scope: { kind: 'task', taskId: task.id },
      cwd: worktree.path,
      worktreeId: worktree.id,
      providerSessionId: session.providerSessionId
    })
    expect(relocated?.launchCheckpoint?.repos[0].worktreeId).toBe(worktree.id)
    const [review] = await listAgentCheckpointDiffs(relocated!, currentWorkspace)
    expect(review.files.map((file) => file.path)).toContain('agent.ts')
    expect(fixture.root).toBe(workspace.path)
  })

  it('blocks dirty Primary checkouts without switching branches or creating task state', async () => {
    const { workspace, repoPath } = await setup(fixtures)
    await git(repoPath, 'switch', '-c', 'feature/dirty')
    const session = await checkpointedSession(workspace, repoPath)
    await writeFile(join(repoPath, 'dirty.ts'), 'not committed\n')

    const plan = await planPrimarySessionMove(session.id)
    expect(plan.eligible).toBe(false)
    expect(plan.reason).toMatch(/dirty.*commit or stash/i)
    await expect(
      movePrimarySessionToTask(session.id, 'Must not move', 'must-not-move')
    ).rejects.toThrow(/dirty/i)
    expect((await git(repoPath, 'branch', '--show-current')).trim()).toBe('feature/dirty')
    expect(getState().workspaces[0].tasks).toEqual([])
  })

  it('moves a workspace-root session with nested repositories as one coordinated task', async () => {
    const fixture = await makeMonuLikeWorkspace(['svc-api'])
    fixtures.push(fixture)
    replaceState(structuredClone(INITIAL_APP_STATE))
    const workspaceId = await addWorkspace(fixture.root)
    const rootRepoId = await registerRepo(workspaceId, fixture.root, 'root')
    const apiPath = join(fixture.root, 'svc-api')
    const apiRepoId = await registerRepo(workspaceId, apiPath, 'backend')
    await git(fixture.root, 'switch', '-c', 'feature/coordinated')
    await git(apiPath, 'switch', '-c', 'feature/coordinated')
    const captured = await captureAgentCheckpoint([
      { repoId: rootRepoId, dir: fixture.root },
      { repoId: apiRepoId, dir: apiPath }
    ])
    if (!captured) throw new Error('checkpoint capture failed')
    const session: AgentSessionRecord = {
      id: randomUUID(),
      title: 'claude · Primary (root)',
      cwd: fixture.root,
      workspaceId,
      scope: { kind: 'primary' },
      agent: 'claude',
      providerSessionId: randomUUID(),
      launchCheckpoint: captured.checkpoint,
      status: 'exited',
      exitCode: 0,
      startedAt: new Date(Date.now() - 60_000).toISOString(),
      endedAt: new Date().toISOString()
    }
    await persistAgentCheckpoint(session.id, captured)
    replaceState({ ...getState(), agentSessions: [session] })

    await writeFile(join(fixture.root, 'root-agent.txt'), 'root work\n')
    await git(fixture.root, 'add', 'root-agent.txt')
    await git(fixture.root, 'commit', '-m', 'root agent work')
    await writeFile(join(apiPath, 'api-agent.txt'), 'api work\n')
    await git(apiPath, 'add', 'api-agent.txt')
    await git(apiPath, 'commit', '-m', 'api agent work')

    const moved = await movePrimarySessionToTask(
      session.id,
      'Coordinated promotion',
      'coordinated-promotion'
    )
    const currentWorkspace = getState().workspaces.find((item) => item.id === workspaceId)!
    const task = currentWorkspace.tasks.find((item) => item.id === moved.taskId)!
    const rootWorktree = task.worktrees.find((item) => item.repoId === rootRepoId)!
    const apiWorktree = task.worktrees.find((item) => item.repoId === apiRepoId)!

    expect(apiWorktree.path).toBe(join(rootWorktree.path, 'svc-api'))
    expect(task.effectiveRootPath).toBe(rootWorktree.path)
    expect((await git(fixture.root, 'branch', '--show-current')).trim()).toBe('main')
    expect((await git(apiPath, 'branch', '--show-current')).trim()).toBe('main')
    expect((await git(rootWorktree.path, 'branch', '--show-current')).trim()).toBe(
      'feature/coordinated'
    )
    expect((await git(apiWorktree.path, 'branch', '--show-current')).trim()).toBe(
      'feature/coordinated'
    )
    expect(await findAgentSession(session.id)).toMatchObject({
      scope: { kind: 'task', taskId: task.id },
      cwd: rootWorktree.path,
      worktreeId: undefined
    })
  })

  it('blocks agent commits made directly on the configured base branch', async () => {
    const { workspace, repoPath } = await setup(fixtures)
    const session = await checkpointedSession(workspace, repoPath)
    await writeFile(join(repoPath, 'on-main.ts'), 'committed on main\n')
    await git(repoPath, 'add', 'on-main.ts')
    await git(repoPath, 'commit', '-m', 'direct main work')

    const plan = await planPrimarySessionMove(session.id)
    expect(plan.eligible).toBe(false)
    expect(plan.reason).toMatch(/work is on the base branch.*create a working branch/i)
    expect((await git(repoPath, 'branch', '--show-current')).trim()).toBe('main')
    expect(getState().workspaces[0].tasks).toEqual([])
  })
})

async function setup(fixtures: MonuLikeFixture[]): Promise<{
  fixture: MonuLikeFixture
  workspace: WorkspaceRoot
  repoPath: string
}> {
  const fixture = await makeMonuLikeWorkspace(['repo-a'])
  fixtures.push(fixture)
  const repoPath = join(fixture.root, 'repo-a')
  const workspace: WorkspaceRoot = {
    id: randomUUID(),
    path: fixture.root,
    name: 'promotion',
    worktreesRootPath: join(dirname(fixture.root), 'worktrees', basename(fixture.root)),
    repos: [repoRecord('repo-a', repoPath)],
    tasks: [],
    detectedUnregistered: [],
    duplicateGroups: []
  }
  replaceState({
    ...structuredClone(INITIAL_APP_STATE),
    workspaces: [workspace],
    activeWorkspaceId: workspace.id
  })
  return { fixture, workspace, repoPath }
}

async function checkpointedSession(
  workspace: WorkspaceRoot,
  repoPath: string
): Promise<AgentSessionRecord> {
  const captured = await captureAgentCheckpoint([{ repoId: 'repo-a', dir: repoPath }])
  if (!captured) throw new Error('checkpoint capture failed')
  const session: AgentSessionRecord = {
    id: randomUUID(),
    title: 'codex · Primary · repo-a',
    cwd: repoPath,
    workspaceId: workspace.id,
    scope: { kind: 'primary' },
    repoId: 'repo-a',
    agent: 'codex',
    providerSessionId: randomUUID(),
    launchCheckpoint: captured.checkpoint,
    status: 'exited',
    exitCode: 0,
    startedAt: new Date(Date.now() - 60_000).toISOString(),
    endedAt: new Date().toISOString()
  }
  await persistAgentCheckpoint(session.id, captured)
  replaceState({
    ...getState(),
    agentSessions: [session]
  })
  return session
}

function repoRecord(id: string, path: string): WorkspaceRoot['repos'][number] {
  return {
    id,
    name: id,
    path,
    relPath: id,
    role: 'other',
    baseBranch: 'main',
    commandProfile: {
      cwdMode: 'repo-root',
      env: {},
      commands: {},
      initSubmodules: false,
      draft: false
    },
    registeredAt: '2026-08-05T00:00:00.000Z'
  }
}
