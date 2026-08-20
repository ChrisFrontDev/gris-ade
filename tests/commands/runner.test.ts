import { realpathSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { getState, replaceState } from '../../src/main/store'
import { INITIAL_APP_STATE } from '../../src/shared/types'
import { addWorkspace, registerRepo } from '../../src/main/workspace/registry'
import { createTask } from '../../src/main/tasks/tasks'
import { resolveTargets, runScoped } from '../../src/main/commands/runner'
import { makeMonuLikeWorkspace, type MonuLikeFixture } from '../fixtures/makeFixture'

describe('scoped command execution', () => {
  let fixture: MonuLikeFixture
  let workspaceId: string
  let rootRepoId: string
  let apiRepoId: string
  let webRepoId: string
  let rootTaskId: string
  let noRootTaskId: string

  beforeAll(async () => {
    replaceState(structuredClone(INITIAL_APP_STATE))
    fixture = await makeMonuLikeWorkspace(['svc-api', 'svc-web'])
    workspaceId = await addWorkspace(fixture.root)
    rootRepoId = await registerRepo(workspaceId, fixture.root, 'root')
    apiRepoId = await registerRepo(workspaceId, join(fixture.root, 'svc-api'), 'backend')
    webRepoId = await registerRepo(workspaceId, join(fixture.root, 'svc-web'), 'frontend')

    // task A: root repo IN scope → effective root is the root task worktree
    rootTaskId = await createTask(workspaceId, 'With root', 'with-root', [
      { repoId: rootRepoId, branch: 'task/with-root', baseRef: 'main', action: 'create' },
      { repoId: apiRepoId, branch: 'task/with-root', baseRef: 'main', action: 'create' }
    ])
    // task B: root repo OUT of scope → effective root is the workspace root
    noRootTaskId = await createTask(workspaceId, 'No root', 'no-root', [
      { repoId: webRepoId, branch: 'task/no-root', baseRef: 'main', action: 'create' }
    ])
  })

  afterAll(async () => {
    await fixture.cleanup()
  })

  function workspace() {
    return getState().workspaces.find((w) => w.id === workspaceId)!
  }
  function task(id: string) {
    return workspace().tasks.find((t) => t.id === id)!
  }

  describe('resolveTargets (pure cwd routing)', () => {
    it('routes workspace-root to the root task worktree when the root repo is in scope', () => {
      const [resolved] = resolveTargets(workspace(), { kind: 'workspace-root' }, task(rootTaskId))
      expect(resolved.cwd).toBe(task(rootTaskId).effectiveRootPath)
    })

    it('routes workspace-root to the original checkout when the root repo is out of scope', () => {
      const [resolved] = resolveTargets(workspace(), { kind: 'workspace-root' }, task(noRootTaskId))
      expect(resolved.cwd).toBe(fixture.root)
    })

    it('routes a repo target to its ready task worktree, else the primary checkout', () => {
      const [inTask] = resolveTargets(workspace(), { kind: 'repo', repoId: apiRepoId }, task(rootTaskId))
      // monorepo layout: nested inside the root repo's worktree
      expect(inTask.cwd).toBe(
        task(rootTaskId).worktrees.find((worktree) => worktree.repoId === apiRepoId)?.path
      )

      const [outOfTask] = resolveTargets(
        workspace(),
        { kind: 'repo', repoId: webRepoId },
        task(rootTaskId)
      )
      expect(outOfTask.cwd).toBe(join(fixture.root, 'svc-web'))
    })

    it('fans out selected/all without merging targets', () => {
      const selected = resolveTargets(
        workspace(),
        { kind: 'selected', repoIds: [apiRepoId, webRepoId] },
        undefined
      )
      expect(selected.map((r) => r.repoId)).toEqual([apiRepoId, webRepoId])
      expect(resolveTargets(workspace(), { kind: 'all' }, undefined)).toHaveLength(3)
    })
  })

  describe('runScoped (real shell execution)', () => {
    it('executes in the routed cwd and groups results per repo', async () => {
      const results = await runScoped(
        workspaceId,
        { kind: 'selected', repoIds: [apiRepoId, webRepoId] },
        'git rev-parse --show-toplevel',
        'adhoc',
        rootTaskId
      )
      expect(results).toHaveLength(2)
      const byRepo = Object.fromEntries(results.map((r) => [r.repoId, r]))
      const apiWorktree = task(rootTaskId).worktrees.find(
        (worktree) => worktree.repoId === apiRepoId
      )!
      expect(realpathSync(byRepo[apiRepoId].stdout.trim())).toBe(realpathSync(apiWorktree.path))
      expect(realpathSync(byRepo[webRepoId].stdout.trim())).toBe(
        realpathSync(join(fixture.root, 'svc-web'))
      )
      expect(results.every((r) => r.exitCode === 0)).toBe(true)
    })

    it('records test outcomes per repo from profile test runs', async () => {
      // give repos a fake test profile: api passes, web fails
      const ws = workspace()
      for (const [repoId, command] of [
        [apiRepoId, 'exit 0'],
        [webRepoId, 'exit 3']
      ] as const) {
        const repo = ws.repos.find((r) => r.id === repoId)!
        repo.commandProfile.commands.test = command
      }

      await runScoped(workspaceId, { kind: 'selected', repoIds: [apiRepoId, webRepoId] }, undefined, 'test')
      expect(getState().testStatus[apiRepoId]).toBe('passed')
      expect(getState().testStatus[webRepoId]).toBe('failed')
    })

    it('skips repos with no profile command for the kind instead of failing the run', async () => {
      const results = await runScoped(workspaceId, { kind: 'repo', repoId: rootRepoId }, undefined, 'lint')
      expect(results[0].exitCode).toBeNull()
      expect(results[0].command).toContain('no lint command')
    })
  })
})
