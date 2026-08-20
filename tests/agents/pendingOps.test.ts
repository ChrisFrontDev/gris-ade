import { appendFile, mkdir, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { beforeAll, afterAll, describe, expect, it } from 'vitest'
import { refreshPendingOps } from '../../src/main/agents/pendingOps'
import { getState, onPersist, replaceState } from '../../src/main/store'
import { auditFile } from '../../src/main/terminal/shim'
import { INITIAL_APP_STATE, type AppState } from '../../src/shared/types'

const TASK_ID = 'pendingops-test-task'
const TASK_CONTEXT = {
  workspaceId: 'ws-1',
  scope: { kind: 'task', taskId: TASK_ID }
} as const
const PRIMARY_CONTEXT = {
  workspaceId: 'ws-1',
  scope: { kind: 'primary' }
} as const

/** the exact JSONL shape the bash shim appends out-of-process */
function shimLine(command: string, blocked: boolean, ts: string): string {
  return (
    JSON.stringify({ ts, source: 'shim', taskId: TASK_ID, cwd: '/tmp/wt', command, blocked }) + '\n'
  )
}

function stateWithTask(): AppState {
  const state = structuredClone(INITIAL_APP_STATE)
  state.workspaces.push({
    id: 'ws-1',
    path: '/tmp/ws',
    name: 'ws',
    worktreesRootPath: '/tmp/ws/worktrees',
    repos: [],
    tasks: [
      {
        id: TASK_ID,
        slug: 'pending',
        title: 'Pending ops',
        repoScopes: {},
        worktrees: [],
        effectiveRootPath: '/tmp/ws',
        createdAt: new Date().toISOString(),
        status: 'active'
      }
    ],
    detectedUnregistered: [],
    duplicateGroups: []
  })
  return state
}

describe('centralized pending remote ops', () => {
  let persistCount = 0

  beforeAll(async () => {
    await rm(auditFile(TASK_CONTEXT), { force: true })
    await rm(auditFile(PRIMARY_CONTEXT), { force: true })
    replaceState(stateWithTask())
    onPersist(() => persistCount++)
  })
  afterAll(async () => {
    await rm(auditFile(TASK_CONTEXT), { force: true })
    await rm(auditFile(PRIMARY_CONTEXT), { force: true })
  })

  it('lifts shim-blocked ops from the audit log into AppState', async () => {
    await mkdir(dirname(auditFile(TASK_CONTEXT)), { recursive: true })
    await appendFile(auditFile(TASK_CONTEXT), shimLine('git push', true, '2026-07-08T10:00:00Z'))

    await refreshPendingOps()
    expect(getState().pendingRemoteOps).toEqual([
      {
        workspaceId: 'ws-1',
        scope: { kind: 'task', taskId: TASK_ID },
        ts: '2026-07-08T10:00:00Z',
        command: 'git push',
        cwd: '/tmp/wt'
      }
    ])
  })

  it('does not touch state when nothing changed (no broadcast churn)', async () => {
    const before = persistCount
    await refreshPendingOps()
    await refreshPendingOps()
    expect(persistCount).toBe(before)
  })

  it('clears an op once a later unblocked run of it is logged', async () => {
    await appendFile(auditFile(TASK_CONTEXT), shimLine('git push', false, '2026-07-08T10:05:00Z'))
    await refreshPendingOps()
    expect(getState().pendingRemoteOps).toEqual([])
  })

  it('also lifts Primary approvals using an isolated workspace audit', async () => {
    await appendFile(
      auditFile(PRIMARY_CONTEXT),
      shimLine('git pull', true, '2026-07-08T10:10:00Z')
    )
    await refreshPendingOps()
    expect(getState().pendingRemoteOps).toEqual([
      {
        workspaceId: 'ws-1',
        scope: { kind: 'primary' },
        ts: '2026-07-08T10:10:00Z',
        command: 'git pull',
        cwd: '/tmp/wt'
      }
    ])
  })
})
