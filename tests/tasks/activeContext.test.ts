import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { getState, replaceState } from '../../src/main/store'
import { INITIAL_APP_STATE } from '../../src/shared/types'
import { addWorkspace, registerRepo } from '../../src/main/workspace/registry'
import { cleanupPlan, cleanupTask, createTask } from '../../src/main/tasks/tasks'
import { makeMonuLikeWorkspace, type MonuLikeFixture } from '../fixtures/makeFixture'

/** The working-context invariants: a new task selects itself; cleanup deselects. */
describe('active task context', () => {
  let fixture: MonuLikeFixture
  let workspaceId: string
  let apiRepoId: string

  beforeAll(async () => {
    replaceState(structuredClone(INITIAL_APP_STATE))
    fixture = await makeMonuLikeWorkspace(['svc-api'])
    workspaceId = await addWorkspace(fixture.root)
    apiRepoId = await registerRepo(workspaceId, join(fixture.root, 'svc-api'), 'backend')
  })
  afterAll(async () => {
    await fixture.cleanup()
  })

  it('a freshly created task becomes the working context', async () => {
    const taskId = await createTask(workspaceId, 'Ctx', 'ctx', [
      { repoId: apiRepoId, branch: 'task/ctx', baseRef: 'main', action: 'create' }
    ])
    expect(getState().activeTaskId).toBe(taskId)
    expect(getState().workspaces[0].lastTaskId).toBe(taskId)
  })

  it('cleaning the active task clears the context', async () => {
    const taskId = getState().activeTaskId!
    const { entries } = await cleanupPlan(workspaceId, taskId)
    const decisions = Object.fromEntries(entries.map((e) => [e.worktreeId, e.defaultAction]))
    await cleanupTask(workspaceId, taskId, decisions, true)

    const task = getState()
      .workspaces.find((w) => w.id === workspaceId)!
      .tasks.find((t) => t.id === taskId)!
    expect(task.status).toBe('cleaned')
    expect(getState().activeTaskId).toBeUndefined()
    expect(getState().workspaces[0].lastTaskId).toBeUndefined()
  })
})
