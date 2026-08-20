import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  confirmTaskDelivery,
  githubCompareUrl,
  planTaskFinish,
  verifyTaskDelivery
} from '../../src/main/tasks/delivery'
import { getState, replaceState } from '../../src/main/store'
import type { RepositoryRecord, TaskRecord, WorkspaceRoot } from '../../src/shared/types'
import { INITIAL_APP_STATE } from '../../src/shared/types'
import { git, makeRepoWithBareRemote, type RemoteFixture } from '../fixtures/makeFixture'

interface DeliveryRepo {
  fixture: RemoteFixture
  repo: RepositoryRecord
  worktreePath: string
  worktreeId: string
  branch: string
}

const fixtures: RemoteFixture[] = []

async function deliveryRepo(name: string, index: number): Promise<DeliveryRepo> {
  const fixture = await makeRepoWithBareRemote()
  fixtures.push(fixture)
  const branch = `task/delivery-${index}`
  const worktreePath = join(fixture.dir, `worktree-${index}`)
  await git(fixture.repo, 'worktree', 'add', '-b', branch, worktreePath, 'main')
  return {
    fixture,
    worktreePath,
    worktreeId: `wt-${index}`,
    branch,
    repo: {
      id: `repo-${index}`,
      name,
      path: fixture.repo,
      relPath: name,
      remoteUrl: `git@github.com:example/${name}.git`,
      role: 'other',
      baseBranch: 'main',
      commandProfile: {
        cwdMode: 'worktree',
        env: {},
        commands: {
          test: `node -e "process.exit(0)"`,
          build: `node -e "process.exit(0)"`
        },
        initSubmodules: false,
        draft: false
      },
      registeredAt: '2026-01-01T00:00:00.000Z'
    }
  }
}

function installState(repos: DeliveryRepo[]): { workspace: WorkspaceRoot; task: TaskRecord } {
  const task: TaskRecord = {
    id: 'task-delivery',
    slug: 'delivery',
    title: 'Delivery',
    repoScopes: Object.fromEntries(repos.map(({ repo }) => [repo.id, 'in-scope'] as const)),
    worktrees: repos.map(({ repo, worktreeId, worktreePath, branch }) => ({
      id: worktreeId,
      repoId: repo.id,
      path: worktreePath,
      branch,
      baseRef: 'main',
      origin: 'created',
      setupState: 'ready'
    })),
    effectiveRootPath: repos[0].worktreePath,
    createdAt: '2026-01-01T00:00:00.000Z',
    status: 'active'
  }
  const workspace: WorkspaceRoot = {
    id: 'workspace-delivery',
    path: repos[0].fixture.dir,
    name: 'delivery',
    worktreesRootPath: join(repos[0].fixture.dir, 'worktrees'),
    repos: repos.map(({ repo }) => repo),
    tasks: [task],
    detectedUnregistered: [],
    duplicateGroups: []
  }
  replaceState({
    ...structuredClone(INITIAL_APP_STATE),
    workspaces: [workspace],
    activeWorkspaceId: workspace.id,
    activeTaskId: task.id
  })
  return { workspace, task }
}

async function commitTaskChange(repo: DeliveryRepo, file = 'feature.ts'): Promise<void> {
  await writeFile(join(repo.worktreePath, file), `export const value = ${Date.now()}\n`)
  await git(repo.worktreePath, 'add', '-A')
  await git(repo.worktreePath, 'commit', '-m', 'task change')
}

afterEach(async () => {
  replaceState(structuredClone(INITIAL_APP_STATE))
  await Promise.all(fixtures.splice(0).map((fixture) => fixture.cleanup()))
})

describe('Finish Task delivery planning', () => {
  it('blocks dirty worktrees and warns that changes must be committed manually', async () => {
    const entry = await deliveryRepo('api', 1)
    const { workspace, task } = installState([entry])
    await writeFile(join(entry.worktreePath, 'dirty.ts'), 'export const dirty = true\n')

    const plan = await planTaskFinish(workspace.id, task.id)
    expect(plan.status).toBe('blocked')
    expect(plan.canVerify).toBe(false)
    expect(plan.repos[0].blockers).toContain(
      'Uncommitted changes must be committed or handled manually.'
    )
  })

  it('blocks the finish workflow while a managed task agent is running', async () => {
    const entry = await deliveryRepo('api', 9)
    const { workspace, task } = installState([entry])
    replaceState({
      ...getState(),
      agentSessions: [
        {
          id: 'agent-running',
          workspaceId: workspace.id,
          scope: { kind: 'task', taskId: task.id },
          agent: 'codex',
          status: 'running',
          startedAt: '2026-01-01T00:00:00.000Z'
        }
      ]
    })

    const plan = await planTaskFinish(workspace.id, task.id)
    expect(plan.runningAgentCount).toBe(1)
    expect(plan.status).toBe('blocked')
    expect(plan.canVerify).toBe(false)
    expect(plan.cleanupEligible).toBe(false)
  })

  it('runs configured checks, verifies base containment, and confirms delivery', async () => {
    const entry = await deliveryRepo('api', 2)
    const { workspace, task } = installState([entry])
    await commitTaskChange(entry)

    const before = await planTaskFinish(workspace.id, task.id)
    expect(before.canVerify).toBe(true)
    expect(before.repos[0].committedAhead).toBe(1)
    expect(before.repos[0].compareUrl).toBe(
      'https://github.com/example/api/compare/main...task%2Fdelivery-2?expand=1'
    )

    const verified = await verifyTaskDelivery(workspace.id, task.id)
    expect(verified.status).toBe('ready-to-deliver')
    expect(verified.repos[0].verification).toBe('passed')
    expect(verified.repos[0].checks.map((check) => check.kind)).toEqual(['test', 'build'])
    expect(getState().lastCommandRun?.results).toHaveLength(2)
    expect(verified.canConfirmDelivery).toBe(false)

    await git(entry.fixture.repo, 'merge', '--ff-only', entry.branch)
    const landed = await planTaskFinish(workspace.id, task.id)
    expect(landed.status).toBe('ready-to-confirm')
    expect(landed.canConfirmDelivery).toBe(true)

    const confirmed = await confirmTaskDelivery(workspace.id, task.id)
    expect(confirmed.status).toBe('delivered')
    expect(confirmed.cleanupEligible).toBe(true)
    expect(getState().workspaces[0].tasks[0].delivery?.confirmedAt).toBeTruthy()
  })

  it('requires verification even when the task head already equals its base', async () => {
    const entry = await deliveryRepo('api', 8)
    const { workspace, task } = installState([entry])

    const unverified = await planTaskFinish(workspace.id, task.id)
    expect(unverified.repos[0].noChanges).toBe(true)
    expect(unverified.canConfirmDelivery).toBe(false)
    await expect(confirmTaskDelivery(workspace.id, task.id)).rejects.toThrow(
      'Every configured base must contain its verified task head'
    )

    const verified = await verifyTaskDelivery(workspace.id, task.id)
    expect(verified.canConfirmDelivery).toBe(true)
  })

  it('makes verification stale after a new task commit', async () => {
    const entry = await deliveryRepo('api', 3)
    const { workspace, task } = installState([entry])
    await commitTaskChange(entry)
    await verifyTaskDelivery(workspace.id, task.id)

    await commitTaskChange(entry, 'later.ts')
    const stale = await planTaskFinish(workspace.id, task.id)
    expect(stale.repos[0].verification).toBe('stale')
    expect(stale.canVerify).toBe(true)
    expect(stale.canConfirmDelivery).toBe(false)
  })

  it('does not bless a commit created while configured checks are running', async () => {
    const entry = await deliveryRepo('api', 10)
    entry.repo.commandProfile.commands.test = [
      `printf 'created during verification\\n' > during-check.txt`,
      'git add during-check.txt',
      `git -c user.name=test -c user.email=test@test.local commit -m during-check`
    ].join(' && ')
    const { workspace, task } = installState([entry])
    await commitTaskChange(entry)
    const headBefore = (await git(entry.worktreePath, 'rev-parse', 'HEAD')).trim()

    const stale = await verifyTaskDelivery(workspace.id, task.id)
    expect(stale.repos[0].verification).toBe('stale')
    expect(getState().workspaces[0].tasks[0].delivery?.verification?.heads).toEqual({
      [entry.repo.id]: headBefore
    })
  })

  it('records failed configured checks and refuses delivery confirmation', async () => {
    const entry = await deliveryRepo('api', 4)
    entry.repo.commandProfile.commands.test = `node -e "process.exit(7)"`
    const { workspace, task } = installState([entry])
    await commitTaskChange(entry)

    const failed = await verifyTaskDelivery(workspace.id, task.id)
    expect(failed.repos[0].verification).toBe('failed')
    expect(failed.repos[0].checks.find((check) => check.kind === 'test')?.exitCode).toBe(7)
    expect(getState().lastCommandRun?.results[0].exitCode).toBe(7)
    expect(failed.canConfirmDelivery).toBe(false)
  })

  it('forecasts base conflicts without modifying either checkout', async () => {
    const entry = await deliveryRepo('api', 5)
    const { workspace, task } = installState([entry])
    await writeFile(join(entry.worktreePath, 'README.md'), '# task\n')
    await git(entry.worktreePath, 'add', 'README.md')
    await git(entry.worktreePath, 'commit', '-m', 'task readme')
    await writeFile(join(entry.fixture.repo, 'README.md'), '# base\n')
    await git(entry.fixture.repo, 'add', 'README.md')
    await git(entry.fixture.repo, 'commit', '-m', 'base readme')

    const plan = await planTaskFinish(workspace.id, task.id)
    expect(plan.repos[0].mergeConflict).toBe(true)
    expect(plan.repos[0].blockers).toContain("The task branch conflicts with 'main'.")
    expect(plan.canVerify).toBe(false)
    expect((await git(entry.worktreePath, 'branch', '--show-current')).trim()).toBe(entry.branch)
    expect((await git(entry.fixture.repo, 'branch', '--show-current')).trim()).toBe('main')
  })

  it('requires every repository base to contain its verified head', async () => {
    const api = await deliveryRepo('api', 6)
    const web = await deliveryRepo('web', 7)
    const { workspace, task } = installState([api, web])
    await Promise.all([commitTaskChange(api), commitTaskChange(web)])
    await verifyTaskDelivery(workspace.id, task.id)

    await git(api.fixture.repo, 'merge', '--ff-only', api.branch)
    expect((await planTaskFinish(workspace.id, task.id)).canConfirmDelivery).toBe(false)

    await git(web.fixture.repo, 'merge', '--ff-only', web.branch)
    const coordinated = await planTaskFinish(workspace.id, task.id)
    expect(coordinated.canConfirmDelivery).toBe(true)
    expect(coordinated.repos.every((repo) => repo.deliveredToBase)).toBe(true)
  })

  it('omits PR handoff for non-GitHub remotes', () => {
    expect(githubCompareUrl('/tmp/origin.git', 'main', 'task/x')).toBeUndefined()
    expect(githubCompareUrl('https://github.com/acme/app.git', 'origin/main', 'task/x')).toBe(
      'https://github.com/acme/app/compare/main...task%2Fx?expand=1'
    )
  })
})
