import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { getState, replaceState } from '../../src/main/store'
import { INITIAL_APP_STATE } from '../../src/shared/types'
import {
  addWorkspace,
  registerRepo,
  setWorktreesRootPath
} from '../../src/main/workspace/registry'
import { createTask } from '../../src/main/tasks/tasks'
import { listDir } from '../../src/main/workspace/files'
import { nearestGitDir } from '../../src/main/workspace/ownership'
import { git, makeMonuLikeWorkspace, type MonuLikeFixture } from '../fixtures/makeFixture'

/** File-panel listings against real git worktrees — the ignore flags must
 *  come from the worktree's own git context, not the primary checkout. */
describe('listDir over task worktrees', () => {
  let fixture: MonuLikeFixture
  let workspaceId: string
  let worktreePath: string

  function workspace() {
    return getState().workspaces.find((w) => w.id === workspaceId)!
  }

  beforeAll(async () => {
    replaceState(structuredClone(INITIAL_APP_STATE))
    fixture = await makeMonuLikeWorkspace(['svc-api'])
    workspaceId = await addWorkspace(fixture.root)
    const apiDir = join(fixture.root, 'svc-api')
    const apiRepoId = await registerRepo(workspaceId, apiDir, 'backend')

    // the repo ignores secret.txt — the worktree inherits that rule
    await writeFile(join(apiDir, '.gitignore'), 'secret.txt\n')
    await git(apiDir, 'add', '-A')
    await git(apiDir, 'commit', '-m', 'ignore secrets')

    const taskId = await createTask(workspaceId, 'Files test', 'files-test', [
      { repoId: apiRepoId, branch: 'task/files-test', baseRef: 'main', action: 'create' }
    ])
    const task = workspace().tasks.find((t) => t.id === taskId)!
    worktreePath = task.worktrees[0].path
    expect(task.worktrees[0].setupState).toBe('ready')

    await writeFile(join(worktreePath, 'notes.md'), '# notes\n')
    await writeFile(join(worktreePath, 'secret.txt'), 'sshh\n')
  })

  afterAll(async () => {
    await fixture.cleanup()
  })

  it('does not dim ordinary worktree files (rules come from the worktree, not the primary checkout)', async () => {
    const entries = await listDir(workspace(), worktreePath)
    const byName = new Map(entries.map((e) => [e.name, e]))
    // the primary root repo gitignores worktrees/ — that rule must NOT leak here
    expect(byName.get('README.md')?.ignored).toBe(false)
    expect(byName.get('notes.md')?.ignored).toBe(false)
  })

  it("dims files the worktree's own .gitignore covers", async () => {
    const entries = await listDir(workspace(), worktreePath)
    const secret = entries.find((e) => e.name === 'secret.txt')
    expect(secret?.ignored).toBe(true)
  })

  it("does not dim the ROOT repo's worktree via the primary .gitignore's worktrees/ rule", async () => {
    // the exact reported bug: the root repo's own worktree lives UNDER
    // worktrees/, which the primary checkout gitignores — its files must
    // still be evaluated inside the worktree, where they are not ignored
    const rootRepoId = await registerRepo(workspaceId, fixture.root, 'root')
    await setWorktreesRootPath(workspaceId, join(fixture.root, 'worktrees'))
    const taskId = await createTask(workspaceId, 'Root files', 'root-files', [
      { repoId: rootRepoId, branch: 'task/root-files', baseRef: 'main', action: 'create' }
    ])
    const task = workspace().tasks.find((t) => t.id === taskId)!
    const rootWt = task.worktrees[0]
    expect(rootWt.setupState).toBe('ready')

    const entries = await listDir(workspace(), rootWt.path)
    const byName = new Map(entries.map((e) => [e.name, e]))
    expect(byName.get('README.md')?.ignored).toBe(false)
    expect(byName.get('docker-compose.yml')?.ignored).toBe(false)
    expect(byName.get('.gitignore')?.ignored).toBe(false)
  })

  it('flags worktree roots as repo roots with the owning repo', async () => {
    const task = workspace().tasks.find((candidate) => candidate.slug === 'files-test')!
    const parent = task.worktreeSetPath!
    const entries = await listDir(workspace(), parent)
    const wtRoot = entries.find((e) => e.path === worktreePath)
    expect(wtRoot?.isRepoRoot).toBe(true)
    expect(wtRoot?.ownerRepoId).toBeTruthy()
  })
})

describe('nearestGitDir', () => {
  it('prefers the deepest containing git root and returns its directory', async () => {
    const fixture = await makeMonuLikeWorkspace(['svc-api'])
    try {
      replaceState(structuredClone(INITIAL_APP_STATE))
      const workspaceId = await addWorkspace(fixture.root)
      const apiRepoId = await registerRepo(workspaceId, join(fixture.root, 'svc-api'), 'backend')
      const taskId = await createTask(workspaceId, 'Near test', 'near-test', [
        { repoId: apiRepoId, branch: 'task/near-test', baseRef: 'main', action: 'create' }
      ])
      const ws = getState().workspaces.find((w) => w.id === workspaceId)!
      const wt = ws.tasks.find((t) => t.id === taskId)!.worktrees[0]

      // inside the worktree → the worktree dir itself, never the primary repo
      expect(nearestGitDir(join(wt.path, 'README.md'), ws)).toBe(wt.path)
      // inside a registered nested repo → that repo
      expect(nearestGitDir(join(fixture.root, 'svc-api', 'README.md'), ws)).toBe(
        join(fixture.root, 'svc-api')
      )
      // outside everything → undefined
      expect(nearestGitDir('/definitely/elsewhere', ws)).toBeUndefined()
    } finally {
      await fixture.cleanup()
    }
  })
})
