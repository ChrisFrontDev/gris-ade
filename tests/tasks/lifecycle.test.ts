import { existsSync } from 'node:fs'
import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { replaceState } from '../../src/main/store'
import { INITIAL_APP_STATE } from '../../src/shared/types'
import { directTaskCleanup } from '../../src/shared/taskCleanup'
import {
  addWorkspace,
  registerRepo,
  setWorktreesRootPath
} from '../../src/main/workspace/registry'
import {
  cleanupPlan,
  cleanupTask,
  createTask,
  planTask,
  renameWorktreeBranch,
  retryWorktree,
  taskWorktreePath
} from '../../src/main/tasks/tasks'
import { getState } from '../../src/main/store'
import { git, makeMonuLikeWorkspace, type MonuLikeFixture } from '../fixtures/makeFixture'

/** End-to-end worktree lifecycle against real git repos in a temp dir. */
describe('task lifecycle', () => {
  let fixture: MonuLikeFixture
  let workspaceId: string
  let rootRepoId: string
  let apiRepoId: string
  let webRepoId: string

  beforeAll(async () => {
    replaceState(structuredClone(INITIAL_APP_STATE))
    fixture = await makeMonuLikeWorkspace(['svc-api', 'svc-web'])
    workspaceId = await addWorkspace(fixture.root)
    rootRepoId = await registerRepo(workspaceId, fixture.root, 'root')
    apiRepoId = await registerRepo(workspaceId, join(fixture.root, 'svc-api'), 'backend')
    webRepoId = await registerRepo(workspaceId, join(fixture.root, 'svc-web'), 'frontend')
  })

  afterAll(async () => {
    await fixture.cleanup()
  })

  function workspace() {
    return getState().workspaces.find((w) => w.id === workspaceId)!
  }

  it('plans a clean task with no collisions and a satisfied exclusion check', async () => {
    const plan = await planTask(workspaceId, 'add-sso', [rootRepoId, apiRepoId])
    expect(plan.worktreesRoot.ready).toBe(true)
    expect(plan.worktreesRoot.location).toBe('external')
    for (const repo of plan.repos) {
      expect(repo.branchExists).toBe(false)
      expect(repo.pathExists).toBe(false)
      expect(repo.detachedHead).toBe(false)
      expect(repo.suggestedBranch).toBe('task/add-sso')
    }
  })

  it('creates linked worktrees for selected repos, leaves others untouched, and routes effective root', async () => {
    const taskId = await createTask(workspaceId, 'Add SSO', 'add-sso', [
      { repoId: rootRepoId, branch: 'task/add-sso', baseRef: 'main', action: 'create' },
      { repoId: apiRepoId, branch: 'task/add-sso', baseRef: 'main', action: 'create' }
    ])

    const task = workspace().tasks.find((t) => t.id === taskId)!
    expect(task.worktrees.every((wt) => wt.setupState === 'ready')).toBe(true)

    const rootWt = taskWorktreePath(workspace(), 'add-sso', rootRepoId, [rootRepoId, apiRepoId])
    // monorepo layout: with the root repo in scope, the api worktree nests
    // INSIDE the root worktree at its original relative path
    const apiWt = join(rootWt, 'svc-api')
    expect(task.worktrees.find((wt) => wt.repoId === apiRepoId)!.path).toBe(apiWt)
    expect(existsSync(apiWt)).toBe(true)
    expect((await git(apiWt, 'branch', '--show-current')).trim()).toBe('task/add-sso')
    // the nested dir is ignored by the root worktree's own gitignore,
    // so the root worktree stays clean despite containing another repo
    const ignored = await git(rootWt, 'check-ignore', 'svc-api/').then(
      () => true,
      () => false
    )
    expect(ignored).toBe(true)

    // unselected repo untouched: no worktree dir, still on main
    expect(existsSync(join(fixture.root, 'worktrees', 'add-sso', 'svc-web'))).toBe(false)
    expect((await git(join(fixture.root, 'svc-web'), 'branch', '--show-current')).trim()).toBe('main')

    // scope map covers every registered repo
    expect(task.repoScopes[webRepoId]).toBe('out-of-scope')
    expect(task.repoScopes[apiRepoId]).toBe('in-scope')

    // effective root = root repo's task worktree (root is in scope)
    expect(task.effectiveRootPath).toBe(rootWt)
    expect(existsSync(rootWt)).toBe(true)
  })

  it('fails one repo on branch collision while others succeed, then recovers via retry with reuse-branch', async () => {
    await git(join(fixture.root, 'svc-web'), 'branch', 'task/collide')

    const plan = await planTask(workspaceId, 'collide', [apiRepoId, webRepoId])
    expect(plan.repos.find((r) => r.repoId === webRepoId)?.branchExists).toBe(true)

    const taskId = await createTask(workspaceId, 'Collide', 'collide', [
      { repoId: apiRepoId, branch: 'task/collide', baseRef: 'main', action: 'create' },
      { repoId: webRepoId, branch: 'task/collide', baseRef: 'main', action: 'create' } // will fail
    ])

    const task = workspace().tasks.find((t) => t.id === taskId)!
    const apiWt = task.worktrees.find((wt) => wt.repoId === apiRepoId)!
    const webWt = task.worktrees.find((wt) => wt.repoId === webRepoId)!
    expect(apiWt.setupState).toBe('ready') // partial failure leaves this usable
    expect(webWt.setupState).toBe('failed')
    expect(webWt.setupError).toContain('already exists')

    await retryWorktree(workspaceId, taskId, webWt.id, {
      repoId: webRepoId,
      branch: 'task/collide',
      baseRef: 'main',
      action: 'reuse-branch'
    })
    expect(
      workspace()
        .tasks.find((t) => t.id === taskId)!
        .worktrees.find((wt) => wt.id === webWt.id)!.setupState
    ).toBe('ready')
  })

  it('blocks dirty created worktrees from default cleanup, deletes them only on explicit confirmation', async () => {
    const taskId = await createTask(workspaceId, 'Dirty', 'dirty-task', [
      { repoId: apiRepoId, branch: 'task/dirty-task', baseRef: 'main', action: 'create' },
      { repoId: webRepoId, branch: 'task/dirty-task-web', baseRef: 'main', action: 'create' }
    ])
    const task = workspace().tasks.find((t) => t.id === taskId)!
    const apiWtPath = task.worktrees.find((wt) => wt.repoId === apiRepoId)!.path
    await writeFile(join(apiWtPath, 'uncommitted.ts'), 'export {}\n')

    const { entries } = await cleanupPlan(workspaceId, taskId)
    const dirtyEntry = entries.find((e) => e.repoId === apiRepoId)!
    const cleanEntry = entries.find((e) => e.repoId === webRepoId)!
    expect(dirtyEntry.dirty).toBe(true)
    expect(dirtyEntry.defaultAction).toBe('skip')
    expect(dirtyEntry.requiresConfirmation).toBe(true)
    expect(cleanEntry.defaultAction).toBe('delete')

    // default decisions: clean removed, dirty preserved
    await cleanupTask(workspaceId, taskId, {}, false)
    let remaining = workspace().tasks.find((t) => t.id === taskId)!
    expect(remaining.worktrees).toHaveLength(1)
    expect(existsSync(apiWtPath)).toBe(true)
    expect(remaining.status).toBe('active')

    // explicit confirmation deletes the dirty worktree
    const wtId = remaining.worktrees[0].id
    await cleanupTask(workspaceId, taskId, { [wtId]: 'delete' }, true)
    remaining = workspace().tasks.find((t) => t.id === taskId)!
    expect(remaining.worktrees).toHaveLength(0)
    expect(remaining.status).toBe('cleaned')
    expect(existsSync(apiWtPath)).toBe(false)
  })

  it('attaches an externally created worktree and detaches (not deletes) it on cleanup', async () => {
    const webRepo = join(fixture.root, 'svc-web')
    const attachPath = taskWorktreePath(workspace(), 'external', webRepoId, [webRepoId])
    await git(webRepo, 'worktree', 'add', '-b', 'task/external', attachPath, 'main')

    const plan = await planTask(workspaceId, 'external', [webRepoId])
    const webPlan = plan.repos[0]
    expect(webPlan.pathExists).toBe(true)
    expect(webPlan.pathIsWorktreeOfRepo).toBe(true)

    const taskId = await createTask(workspaceId, 'External', 'external', [
      { repoId: webRepoId, branch: 'task/external', baseRef: 'main', action: 'attach' }
    ])
    const task = workspace().tasks.find((t) => t.id === taskId)!
    expect(task.worktrees[0].origin).toBe('attached')
    expect(task.worktrees[0].setupState).toBe('ready')

    const { entries } = await cleanupPlan(workspaceId, taskId)
    expect(entries[0].defaultAction).toBe('detach')

    await cleanupTask(workspaceId, taskId, {}, false)
    expect(workspace().tasks.find((t) => t.id === taskId)!.worktrees).toHaveLength(0)
    // the external worktree directory survives a detach
    expect(existsSync(attachPath)).toBe(true)
  })

  it('executes the task-menu shortcut without deleting attached worktrees or task branches', async () => {
    const apiRepo = join(fixture.root, 'svc-api')
    const webRepo = join(fixture.root, 'svc-web')
    const attachPath = taskWorktreePath(workspace(), 'menu-cleanup', webRepoId, [
      apiRepoId,
      webRepoId
    ])
    await git(webRepo, 'worktree', 'add', '-b', 'task/menu-cleanup-web', attachPath, 'main')

    const taskId = await createTask(workspaceId, 'Menu cleanup', 'menu-cleanup', [
      {
        repoId: apiRepoId,
        branch: 'task/menu-cleanup-api',
        baseRef: 'main',
        action: 'create'
      },
      {
        repoId: webRepoId,
        branch: 'task/menu-cleanup-web',
        baseRef: 'main',
        action: 'attach'
      }
    ])
    const task = workspace().tasks.find((candidate) => candidate.id === taskId)!
    const created = task.worktrees.find((worktree) => worktree.repoId === apiRepoId)!
    await writeFile(join(created.path, 'uncommitted.ts'), 'export {}\n')

    const { entries } = await cleanupPlan(workspaceId, taskId)
    const shortcut = directTaskCleanup(entries)
    await cleanupTask(workspaceId, taskId, shortcut.decisions, false)

    expect(workspace().tasks.find((candidate) => candidate.id === taskId)!.status).toBe('cleaned')
    expect(existsSync(created.path)).toBe(false)
    expect(existsSync(attachPath)).toBe(true)
    expect(await git(apiRepo, 'branch', '--list', 'task/menu-cleanup-api')).toContain(
      'task/menu-cleanup-api'
    )
  })

  it('persists the base ref per worktree so reviews diff against the actual fork point', async () => {
    const apiRepo = join(fixture.root, 'svc-api')
    // a develop branch that is ahead of main
    await git(apiRepo, 'branch', 'develop', 'main')
    await git(apiRepo, 'worktree', 'add', join(fixture.root, 'tmp-dev'), 'develop')
    await writeFile(join(fixture.root, 'tmp-dev', 'develop-only.ts'), 'export {}\n')
    await git(join(fixture.root, 'tmp-dev'), 'add', '-A')
    await git(join(fixture.root, 'tmp-dev'), 'commit', '-m', 'develop-only change')
    await git(apiRepo, 'worktree', 'remove', join(fixture.root, 'tmp-dev'))

    const taskId = await createTask(workspaceId, 'FromDev', 'from-dev', [
      { repoId: apiRepoId, branch: 'task/from-dev', baseRef: 'develop', action: 'create' }
    ])
    const worktree = workspace().tasks.find((t) => t.id === taskId)!.worktrees[0]
    expect(worktree.baseRef).toBe('develop')

    // diffing against the persisted base yields no changes for a fresh
    // branch (generated agent files are untracked and UI-filtered);
    // the repo-default base (main) would falsely show develop's work
    const { listChangedFiles } = await import('../../src/main/git/diff')
    const { isGeneratedPath } = await import('../../src/shared/generated')
    const vsBase = (await listChangedFiles(worktree.path, worktree.baseRef!)).filter(
      (f) => !isGeneratedPath(f.path)
    )
    expect(vsBase).toHaveLength(0)
    const vsMain = await listChangedFiles(worktree.path, 'main')
    expect(vsMain.map((f) => f.path)).toContain('develop-only.ts')
  })

  it('renames a created worktree branch, refuses collisions and attached worktrees', async () => {
    const taskId = await createTask(workspaceId, 'Rename', 'rename-me', [
      { repoId: apiRepoId, branch: 'task/rename-me', baseRef: 'main', action: 'create' }
    ])
    const task = workspace().tasks.find((t) => t.id === taskId)!
    const worktree = task.worktrees[0]

    await renameWorktreeBranch(workspaceId, taskId, worktree.id, 'task/renamed')
    const renamed = workspace().tasks.find((t) => t.id === taskId)!.worktrees[0]
    expect(renamed.branch).toBe('task/renamed')
    expect((await git(renamed.path, 'branch', '--show-current')).trim()).toBe('task/renamed')

    // collision with an existing branch is refused
    await expect(
      renameWorktreeBranch(workspaceId, taskId, worktree.id, 'main')
    ).rejects.toThrow(/already exists/)

    // attached worktrees are not ours to rename
    const webRepo = join(fixture.root, 'svc-web')
    const attachPath = taskWorktreePath(workspace(), 'rename-ext', webRepoId, [webRepoId])
    await git(webRepo, 'worktree', 'add', '-b', 'task/rename-ext', attachPath, 'main')
    const extTaskId = await createTask(workspaceId, 'RenameExt', 'rename-ext', [
      { repoId: webRepoId, branch: 'task/rename-ext', baseRef: 'main', action: 'attach' }
    ])
    const extWorktree = workspace().tasks.find((t) => t.id === extTaskId)!.worktrees[0]
    await expect(
      renameWorktreeBranch(workspaceId, extTaskId, extWorktree.id, 'task/nope')
    ).rejects.toThrow(/limited to worktrees gris-ade created/)
  })

  it('nested cleanup refuses to delete the root while a child survives inside it', async () => {
    const taskId = await createTask(workspaceId, 'Nested clean', 'nested-clean', [
      { repoId: rootRepoId, branch: 'task/nested-clean', baseRef: 'main', action: 'create' },
      { repoId: apiRepoId, branch: 'task/nested-clean', baseRef: 'main', action: 'create' }
    ])
    const task = workspace().tasks.find((t) => t.id === taskId)!
    const rootWt = task.worktrees.find((wt) => wt.repoId === rootRepoId)!
    const apiWt = task.worktrees.find((wt) => wt.repoId === apiRepoId)!
    expect(apiWt.path.startsWith(rootWt.path)).toBe(true)

    // dirty the CHILD so default cleanup skips it — the root must then
    // refuse deletion (removing it would destroy the surviving child)
    await writeFile(join(apiWt.path, 'wip.ts'), 'export {}\n')
    await cleanupTask(workspaceId, taskId, {}, false)

    let remaining = workspace().tasks.find((t) => t.id === taskId)!
    expect(remaining.worktrees).toHaveLength(2)
    expect(existsSync(apiWt.path)).toBe(true)
    expect(
      remaining.worktrees.find((wt) => wt.id === rootWt.id)!.setupError
    ).toMatch(/still lives inside/)

    // explicit full delete: child goes first (deepest path), then the root
    await cleanupTask(
      workspaceId,
      taskId,
      { [apiWt.id]: 'delete', [rootWt.id]: 'delete' },
      true
    )
    remaining = workspace().tasks.find((t) => t.id === taskId)!
    expect(remaining.status).toBe('cleaned')
    expect(existsSync(rootWt.path)).toBe(false)
    // both repos' worktree registrations are gone
    expect(await git(fixture.root, 'worktree', 'list')).not.toContain('nested-clean')
    expect(await git(join(fixture.root, 'svc-api'), 'worktree', 'list')).not.toContain(
      'nested-clean'
    )
  })

  it('nested creation survives a stale gitlink on the base branch (empty-dir artifact)', async () => {
    // reproduce the accidental `git add <nested-repo>` gitlink: force-add
    // svc-api as a 160000 entry on the root repo's main branch — the root
    // worktree checkout then materializes it as an EMPTY directory exactly
    // where the nested child worktree must go
    await git(fixture.root, 'add', '-f', 'svc-api')
    await git(fixture.root, 'commit', '-m', 'accidental gitlink')

    try {
      const taskId = await createTask(workspaceId, 'Gitlink', 'gitlink-task', [
        { repoId: rootRepoId, branch: 'task/gitlink-task', baseRef: 'main', action: 'create' },
        { repoId: apiRepoId, branch: 'task/gitlink-task', baseRef: 'main', action: 'create' }
      ])
      const task = workspace().tasks.find((t) => t.id === taskId)!
      expect(task.worktrees.every((wt) => wt.setupState === 'ready')).toBe(true)
      const apiWt = task.worktrees.find((wt) => wt.repoId === apiRepoId)!
      expect(existsSync(join(apiWt.path, 'README.md'))).toBe(true)
    } finally {
      await git(fixture.root, 'rm', '--cached', 'svc-api')
      await git(fixture.root, 'commit', '-m', 'drop gitlink')
    }
  })

  it('refuses task creation when worktrees_dir is not excluded', async () => {
    const bare = await makeMonuLikeWorkspace(['svc-x'])
    try {
      // remove the exclusion: rewrite .gitignore without worktrees/
      await writeFile(join(bare.root, '.gitignore'), 'svc-x/\nprojects/\n')
      await git(bare.root, 'add', '-A')
      await git(bare.root, 'commit', '-m', 'drop worktrees exclusion')

      const wsId = await addWorkspace(bare.root)
      const repoId = await registerRepo(wsId, join(bare.root, 'svc-x'))
      await setWorktreesRootPath(wsId, join(bare.root, 'worktrees'))
      const plan = await planTask(wsId, 't', [repoId])
      expect(plan.worktreesRoot.ready).toBe(false)
      await expect(
        createTask(wsId, 'T', 't', [
          { repoId, branch: 'task/t', baseRef: 'main', action: 'create' }
        ])
      ).rejects.toThrow(/not excluded/)
    } finally {
      await bare.cleanup()
    }
  })

  it('changes only future task locations and cleans older tasks from their recorded directory', async () => {
    const originalRoot = workspace().worktreesRootPath
    const alternateRoot = join(fixture.root, '..', `gris-alternate-worktrees-${Date.now()}`)
    const createdTaskIds: string[] = []
    try {
      const firstTaskId = await createTask(workspaceId, 'Original location', 'original-location', [
        {
          repoId: webRepoId,
          branch: 'task/original-location',
          baseRef: 'main',
          action: 'create'
        }
      ])
      createdTaskIds.push(firstTaskId)
      const firstTask = workspace().tasks.find((task) => task.id === firstTaskId)!
      const firstSetPath = firstTask.worktreeSetPath!

      const appliedAlternateRoot = await setWorktreesRootPath(workspaceId, alternateRoot)
      const secondTaskId = await createTask(workspaceId, 'Future location', 'future-location', [
        {
          repoId: webRepoId,
          branch: 'task/future-location',
          baseRef: 'main',
          action: 'create'
        }
      ])
      createdTaskIds.push(secondTaskId)
      const secondTask = workspace().tasks.find((task) => task.id === secondTaskId)!

      expect(firstTask.worktreeSetPath).toBe(join(originalRoot, 'original-location'))
      expect(secondTask.worktreeSetPath).toBe(join(appliedAlternateRoot, 'future-location'))
      expect(secondTask.worktrees[0].path.startsWith(`${appliedAlternateRoot}/`)).toBe(true)

      const firstPlan = await cleanupPlan(workspaceId, firstTaskId)
      await cleanupTask(
        workspaceId,
        firstTaskId,
        Object.fromEntries(firstPlan.entries.map((entry) => [entry.worktreeId, 'delete'])),
        false
      )
      expect(existsSync(firstSetPath)).toBe(false)
      expect(existsSync(secondTask.worktrees[0].path)).toBe(true)
    } finally {
      for (const taskId of createdTaskIds) {
        const task = workspace().tasks.find((candidate) => candidate.id === taskId)
        if (!task?.worktrees.length) continue
        const plan = await cleanupPlan(workspaceId, taskId)
        await cleanupTask(
          workspaceId,
          taskId,
          Object.fromEntries(plan.entries.map((entry) => [entry.worktreeId, 'delete'])),
          false
        )
      }
      await setWorktreesRootPath(workspaceId, originalRoot)
      await rm(alternateRoot, { recursive: true, force: true })
    }
  })
})
