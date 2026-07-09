import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { getState, replaceState, update } from '../../src/main/store'
import { INITIAL_APP_STATE } from '../../src/shared/types'
import { addWorkspace, registerRepo } from '../../src/main/workspace/registry'
import { createTask, setWorktreeBaseRef } from '../../src/main/tasks/tasks'
import { listChangedFiles } from '../../src/main/git/diff'
import { git, makeMonuLikeWorkspace, type MonuLikeFixture } from '../fixtures/makeFixture'

/** Durable base-ref changes against real git worktrees. */
describe('setWorktreeBaseRef', () => {
  let fixture: MonuLikeFixture
  let workspaceId: string
  let taskId: string
  let worktreeId: string
  let worktreePath: string

  function worktree() {
    return getState()
      .workspaces.find((w) => w.id === workspaceId)!
      .tasks.find((t) => t.id === taskId)!
      .worktrees.find((wt) => wt.id === worktreeId)!
  }

  beforeAll(async () => {
    replaceState(structuredClone(INITIAL_APP_STATE))
    fixture = await makeMonuLikeWorkspace(['svc-api'])
    workspaceId = await addWorkspace(fixture.root)
    const apiDir = join(fixture.root, 'svc-api')
    const apiRepoId = await registerRepo(workspaceId, apiDir, 'backend')

    // old-base marks the initial commit; main then advances by one commit
    // BEFORE the task forks, so old-base vs main produce different diffs
    await git(apiDir, 'branch', 'old-base')
    await writeFile(join(apiDir, 'later.txt'), 'landed on main after old-base\n')
    await git(apiDir, 'add', '-A')
    await git(apiDir, 'commit', '-m', 'later commit on main')

    taskId = await createTask(workspaceId, 'Base ref test', 'base-ref', [
      { repoId: apiRepoId, branch: 'task/base-ref', baseRef: 'main', action: 'create' }
    ])
    const task = getState()
      .workspaces.find((w) => w.id === workspaceId)!
      .tasks.find((t) => t.id === taskId)!
    worktreeId = task.worktrees[0].id
    worktreePath = task.worktrees[0].path
    expect(task.worktrees[0].setupState).toBe('ready')
  })

  afterAll(async () => {
    await fixture.cleanup()
  })

  it('records a valid ref and the review diff follows it', async () => {
    expect(worktree().baseRef).toBe('main')
    // only the generated agent settings are present vs main — later.txt is in the fork
    expect((await listChangedFiles(worktreePath, 'main')).map((f) => f.path)).not.toContain(
      'later.txt'
    )

    await setWorktreeBaseRef(workspaceId, taskId, worktreeId, 'old-base')

    expect(worktree().baseRef).toBe('old-base')
    const files = await listChangedFiles(worktreePath, worktree().baseRef!)
    expect(files.map((f) => f.path)).toContain('later.txt')
  })

  it('trims whitespace around the ref', async () => {
    await setWorktreeBaseRef(workspaceId, taskId, worktreeId, '  main  ')
    expect(worktree().baseRef).toBe('main')
  })

  it('rejects an unknown ref and leaves the record untouched', async () => {
    await expect(
      setWorktreeBaseRef(workspaceId, taskId, worktreeId, 'no-such-branch')
    ).rejects.toThrow()
    expect(worktree().baseRef).toBe('main')
  })

  it('rejects flag-like and empty refs without touching git', async () => {
    await expect(setWorktreeBaseRef(workspaceId, taskId, worktreeId, '--all')).rejects.toThrow(
      /invalid ref/i
    )
    await expect(setWorktreeBaseRef(workspaceId, taskId, worktreeId, '   ')).rejects.toThrow(
      /invalid ref/i
    )
  })

  it('rejects refs that exist but are not commits', async () => {
    const apiDir = join(fixture.root, 'svc-api')
    // a tag pointing at a tree object resolves, but not to ^{commit}
    const tree = (await git(apiDir, 'rev-parse', 'HEAD^{tree}')).trim()
    await git(apiDir, 'tag', 'tree-tag', tree)
    await expect(setWorktreeBaseRef(workspaceId, taskId, worktreeId, 'tree-tag')).rejects.toThrow()
  })

  it('rejects when the worktree is not ready', async () => {
    update((draft) => {
      const wt = draft.workspaces
        .find((w) => w.id === workspaceId)
        ?.tasks.find((t) => t.id === taskId)
        ?.worktrees.find((x) => x.id === worktreeId)
      if (wt) wt.setupState = 'pending'
    })
    await expect(setWorktreeBaseRef(workspaceId, taskId, worktreeId, 'main')).rejects.toThrow(
      /not ready/i
    )
    update((draft) => {
      const wt = draft.workspaces
        .find((w) => w.id === workspaceId)
        ?.tasks.find((t) => t.id === taskId)
        ?.worktrees.find((x) => x.id === worktreeId)
      if (wt) wt.setupState = 'ready'
    })
  })

  it('rejects unknown workspace/task/worktree ids', async () => {
    await expect(setWorktreeBaseRef('nope', taskId, worktreeId, 'main')).rejects.toThrow()
    await expect(setWorktreeBaseRef(workspaceId, 'nope', worktreeId, 'main')).rejects.toThrow()
    await expect(setWorktreeBaseRef(workspaceId, taskId, 'nope', 'main')).rejects.toThrow()
  })
})
