import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { getState, replaceState, update } from '../../src/main/store'
import { INITIAL_APP_STATE } from '../../src/shared/types'
import { addWorkspace, registerRepo, setWorktreesRootPath } from '../../src/main/workspace/registry'
import { cleanupPlan, cleanupTask, createTask } from '../../src/main/tasks/tasks'
import { git, makeMonuLikeWorkspace, type MonuLikeFixture } from '../fixtures/makeFixture'

let fixture: MonuLikeFixture
let workspaceId: string
let rootRepoId: string
let childRepoId: string
const workspace = () => getState().workspaces.find(w => w.id === workspaceId)!

beforeEach(async () => {
  replaceState(structuredClone(INITIAL_APP_STATE))
  fixture = await makeMonuLikeWorkspace(['svc-api'])
  workspaceId = await addWorkspace(fixture.root)
  rootRepoId = await registerRepo(workspaceId, fixture.root, 'root')
  childRepoId = await registerRepo(workspaceId, join(fixture.root, 'svc-api'), 'backend')
})

afterEach(async () => {
  await rm(workspace().worktreesRootPath, { recursive: true, force: true })
  await fixture.cleanup()
})

async function createNestedTask() {
  const id = await createTask(workspaceId, 'Safety', 'safety', [rootRepoId, childRepoId].map(repoId => ({
    repoId, branch: 'task/safety', baseRef: 'main', action: 'create' as const
  })))
  return workspace().tasks.find(t => t.id === id)!
}

it('preserves a detached nested worktree on cleanup and subsequent attempts', async () => {
  const task = await createNestedTask()
  const root = task.worktrees.find(w => w.repoId === rootRepoId)!
  const child = task.worktrees.find(w => w.repoId === childRepoId)!
  const valuable = join(child.path, 'valuable.txt')
  await writeFile(valuable, 'uncommitted work')
  await cleanupTask(workspaceId, task.id, { [child.id]: 'detach' }, false)
  expect(await readFile(valuable, 'utf8')).toBe('uncommitted work')
  expect(workspace().tasks.find(t => t.id === task.id)!.worktrees.map(w => w.id)).toEqual([root.id])
  // Simulate reloading durable state; detaching must not lose the safety boundary.
  replaceState(JSON.parse(JSON.stringify(getState())))
  await cleanupTask(workspaceId, task.id, {}, false)
  expect(await readFile(valuable, 'utf8')).toBe('uncommitted work')
  expect(await git(join(fixture.root, 'svc-api'), 'worktree', 'list')).toContain(child.path)
  // Once the external owner removes the child, ordinary parent cleanup works.
  await git(join(fixture.root, 'svc-api'), 'worktree', 'remove', '--force', child.path)
  await cleanupTask(workspaceId, task.id, {}, false)
  expect(existsSync(root.path)).toBe(false)
  expect(workspace().tasks.find(t => t.id === task.id)!.status).toBe('cleaned')
})

it.each(['ready', 'failed'] as const)('rejects failed status for %s setup before deleting any worktree, even with stale explicit decisions', async setupState => {
  const task = await createNestedTask()
  const child = task.worktrees.find(w => w.repoId === childRepoId)!
  const plan = await cleanupPlan(workspaceId, task.id)
  const decisions = Object.fromEntries(plan.entries.map(e => [e.worktreeId, 'delete' as const]))
  const valuable = join(child.path, 'valuable.txt')
  await writeFile(valuable, 'uncommitted work')
  const index = (await git(child.path, 'rev-parse', '--git-path', 'index')).trim()
  const originalIndex = await readFile(index)
  await writeFile(index, 'corrupt index')
  update(draft => {
    draft.workspaces.find(w => w.id === workspaceId)!.tasks.find(t => t.id === task.id)!
      .worktrees.find(w => w.id === child.id)!.setupState = setupState
  })
  await expect(cleanupPlan(workspaceId, task.id)).rejects.toThrow(/status/i)
  await expect(cleanupTask(workspaceId, task.id, {}, false)).rejects.toThrow(/status/i)
  await expect(cleanupTask(workspaceId, task.id, decisions, false)).rejects.toThrow(/status/i)
  expect(await readFile(valuable, 'utf8')).toBe('uncommitted work')
  expect(workspace().tasks.find(t => t.id === task.id)!.worktrees).toHaveLength(2)
  await writeFile(index, originalIndex)
  expect((await cleanupPlan(workspaceId, task.id)).entries.find(e => e.worktreeId === child.id)?.defaultAction).toBe('skip')
  await cleanupTask(workspaceId, task.id, decisions, false)
  expect(workspace().tasks.find(t => t.id === task.id)!.status).toBe('cleaned')
})

it('allows detaching the entire nested set without deleting files or branches', async () => {
  const task = await createNestedTask()
  const decisions = Object.fromEntries(task.worktrees.map(w => [w.id, 'detach' as const]))
  await cleanupTask(workspaceId, task.id, decisions, true)
  expect(workspace().tasks.find(t => t.id === task.id)!.status).toBe('cleaned')
  for (const wt of task.worktrees) {
    expect(existsSync(wt.path)).toBe(true)
    expect((await git(wt.path, 'branch', '--show-current')).trim()).toBe('task/safety')
  }
})

it('protects retained children when their parent is reattached through a different path alias', async () => {
  const canonicalRoot = workspace().worktreesRootPath
  await mkdir(canonicalRoot, { recursive: true })
  const alias = join(fixture.root, 'worktrees')
  await symlink(canonicalRoot, alias)
  // Legacy/config-loaded roots retain their alias spelling until settings change.
  update(draft => { draft.workspaces.find(w => w.id === workspaceId)!.worktreesRootPath = alias })
  const task = await createNestedTask()
  const child = task.worktrees.find(w => w.repoId === childRepoId)!
  await writeFile(join(child.path, 'valuable.txt'), 'keep through aliases')
  await cleanupTask(workspaceId, task.id,
    Object.fromEntries(task.worktrees.map(w => [w.id, 'detach' as const])), false)
  await setWorktreesRootPath(workspaceId, canonicalRoot)
  const reattachedId = await createTask(workspaceId, 'Reattached', 'safety', [{
    repoId: rootRepoId, branch: 'task/safety', baseRef: 'main', action: 'attach'
  }])
  const parent = workspace().tasks.find(t => t.id === reattachedId)!.worktrees[0]
  expect(parent.setupState).toBe('ready')
  await cleanupTask(workspaceId, reattachedId, { [parent.id]: 'delete' }, false)
  expect(await readFile(join(child.path, 'valuable.txt'), 'utf8')).toBe('keep through aliases')
})
