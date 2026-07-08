import { execFile } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { getState, replaceState } from '../../src/main/store'
import { INITIAL_APP_STATE } from '../../src/shared/types'
import { addWorkspace, registerRepo } from '../../src/main/workspace/registry'
import { createTask } from '../../src/main/tasks/tasks'
import { approveAndRun, listBlockedOps } from '../../src/main/agents/approvals'
import { auditFile, ensureShims, shimDir, shimEnv } from '../../src/main/terminal/shim'
import { makeMonuLikeWorkspace, type MonuLikeFixture } from '../fixtures/makeFixture'

const execFileAsync = promisify(execFile)

describe('remote-operation approvals', () => {
  let fixture: MonuLikeFixture
  let workspaceId: string
  let taskId: string
  let worktreePath: string

  beforeAll(async () => {
    replaceState(structuredClone(INITIAL_APP_STATE))
    fixture = await makeMonuLikeWorkspace(['svc-api'])
    workspaceId = await addWorkspace(fixture.root)
    const repoId = await registerRepo(workspaceId, join(fixture.root, 'svc-api'), 'backend')
    taskId = await createTask(workspaceId, 'Approvals', 'approvals', [
      { repoId, branch: 'task/approvals', baseRef: 'main', action: 'create' }
    ])
    worktreePath = join(fixture.root, 'worktrees', 'approvals', 'svc-api')
    await ensureShims(taskId)
  })

  afterAll(async () => {
    await fixture.cleanup()
    await rm(shimDir(taskId), { recursive: true, force: true })
    await rm(auditFile(taskId), { force: true })
  })

  it('surfaces shim-blocked operations as pending approvals', async () => {
    // simulate an agent hitting the shim block inside the task worktree
    await execFileAsync(join(shimDir(taskId), 'git'), ['merge', '--abort'], {
      cwd: worktreePath,
      env: { ...process.env, ...shimEnv(taskId) }
    }).catch(() => undefined)

    const ops = await listBlockedOps(taskId)
    expect(ops).toHaveLength(1)
    expect(ops[0].command).toBe('git merge --abort')
    // the shim logs the physical $PWD — compare canonically
    expect(realpathSync(ops[0].cwd)).toBe(realpathSync(worktreePath))
  })

  it('approve re-runs through the shim (audited, blocked:false) and clears the pending list', async () => {
    const workspace = getState().workspaces.find((w) => w.id === workspaceId)!
    const [op] = await listBlockedOps(taskId)

    const result = await approveAndRun(workspace, taskId, op)
    // merge --abort with no merge in progress: REAL git's error, not the shim block
    expect(result.stderr).not.toContain('blocked in agent sessions')
    expect(result.stderr.toLowerCase()).toContain('merge')
    expect(result.repoId).toBeDefined()

    // the approved run cleared it from pending
    expect(await listBlockedOps(taskId)).toHaveLength(0)
    // and the outcome landed in the grouped output panel state
    expect(getState().lastCommandRun?.label).toBe('approved: git merge --abort')
  })

  it('refuses approvals whose cwd is outside the task', async () => {
    const workspace = getState().workspaces.find((w) => w.id === workspaceId)!
    await expect(
      approveAndRun(workspace, taskId, { ts: 'x', command: 'git push', cwd: '/tmp' })
    ).rejects.toThrow(/outside the task/)
  })
})
