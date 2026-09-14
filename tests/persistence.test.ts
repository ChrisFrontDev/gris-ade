import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadPersistedState, persistNow } from '../src/main/persistence'
import { INITIAL_APP_STATE, type AppState } from '../src/shared/types'

describe('persistence strips transient state', () => {
  it('never writes git status, agent sessions or pending ops to disk', async () => {
    const state: AppState = structuredClone(INITIAL_APP_STATE)
    state.gitStatus['r1'] = {
      repoId: 'r1',
      branch: 'main',
      detached: false,
      headSha: 'abc',
      dirty: true,
      staged: ['x'],
      unstaged: [],
      untracked: [],
      upstream: 'origin/main',
      hasUpstream: true,
      ahead: 1,
      behind: 0,
      conflicted: []
    }
    state.worktreeGitStatus['wt1'] = state.gitStatus['r1']
    state.agentSessions.push({
      id: 'p1',
      workspaceId: 'w',
      scope: { kind: 'task', taskId: 't' },
      repoId: 'r1',
      worktreeId: 'wt1',
      agent: 'claude',
      status: 'running',
      startedAt: new Date().toISOString()
    })
    state.pendingRemoteOps.push({
      workspaceId: 'w',
      scope: { kind: 'task', taskId: 't' },
      ts: 'now',
      command: 'git push',
      cwd: '/x'
    })

    await persistNow(state)

    // the electron stub points userData at the OS temp dir
    const written = JSON.parse(await readFile(join(tmpdir(), 'state', 'app.json'), 'utf8'))
    expect(written.gitStatus).toEqual({})
    expect(written.worktreeGitStatus).toEqual({})
    expect(written.agentSessions).toEqual([])
    expect(written.pendingRemoteOps).toEqual([])
  })

  it('openTargets are settings, not transient — they round-trip', async () => {
    const state: AppState = structuredClone(INITIAL_APP_STATE)
    state.openTargets.push({ id: 'ot1', label: 'VS Code', appName: 'Visual Studio Code' })

    await persistNow(state)
    const loaded = await loadPersistedState()
    expect(loaded.openTargets).toEqual([
      { id: 'ot1', label: 'VS Code', appName: 'Visual Studio Code' }
    ])
  })

  it('task board placements persist (they live inside workspaces)', async () => {
    const state: AppState = structuredClone(INITIAL_APP_STATE)
    state.workspaces.push({
      id: 'ws1',
      path: '/ws',
      name: 'ws',
      worktreesRootPath: '/ws/worktrees',
      repos: [],
      tasks: [
        {
          id: 't1',
          slug: 's',
          title: 'T',
          repoScopes: {},
          worktrees: [],
          detachedWorktreePaths: ['/ws/worktrees/s/root/child'],
          effectiveRootPath: '/ws',
          createdAt: '2026-01-01T00:00:00.000Z',
          status: 'active',
          board: { column: 'in-review', derivedAtSet: 'backlog', setAt: '2026-01-02T00:00:00.000Z' },
          delivery: {
            verification: {
              id: 'verify-1',
              startedAt: '2026-01-02T00:00:00.000Z',
              completedAt: '2026-01-02T00:01:00.000Z',
              heads: { r1: 'abc' },
              checks: [
                {
                  repoId: 'r1',
                  kind: 'test',
                  status: 'passed',
                  command: 'npm test',
                  exitCode: 0,
                  durationMs: 1000
                }
              ]
            }
          }
        }
      ],
      detectedUnregistered: [],
      duplicateGroups: []
    })

    await persistNow(state)
    const loaded = await loadPersistedState()
    expect(loaded.workspaces[0].tasks[0].board).toEqual({
      column: 'in-review',
      derivedAtSet: 'backlog',
      setAt: '2026-01-02T00:00:00.000Z'
    })
    expect(loaded.workspaces[0].tasks[0].delivery?.verification?.heads).toEqual({ r1: 'abc' })
    expect(loaded.workspaces[0].tasks[0].detachedWorktreePaths).toEqual(['/ws/worktrees/s/root/child'])
  })

  it('state files written before openTargets existed load with an empty list', async () => {
    const state = structuredClone(INITIAL_APP_STATE) as Partial<AppState>
    delete state.openTargets
    await persistNow(state as AppState)

    const loaded = await loadPersistedState()
    expect(loaded.openTargets).toEqual([])
  })

  it('migrates legacy relative worktree directories without relocating tasks', async () => {
    const state = structuredClone(INITIAL_APP_STATE)
    const legacyWorkspace = {
      id: 'legacy-workspace',
      path: '/legacy/workspace',
      name: 'workspace',
      worktreesDir: 'worktrees',
      repos: [],
      tasks: [
        {
          id: 'legacy-task',
          slug: 'keep-here',
          title: 'Keep here',
          repoScopes: {},
          worktrees: [],
          effectiveRootPath: '/legacy/workspace',
          createdAt: '2026-01-01T00:00:00.000Z',
          status: 'active'
        }
      ],
      detectedUnregistered: [],
      duplicateGroups: []
    }
    state.workspaces.push(legacyWorkspace as unknown as AppState['workspaces'][number])

    await persistNow(state)
    const loaded = await loadPersistedState()
    const workspace = loaded.workspaces[0]

    expect(workspace.worktreesRootPath).toBe('/legacy/workspace/worktrees')
    expect(workspace.tasks[0].worktreeSetPath).toBe(
      '/legacy/workspace/worktrees/keep-here'
    )
    expect('worktreesDir' in workspace).toBe(false)
  })

  it('applies each active workspace startup-context preference', async () => {
    const state: AppState = structuredClone(INITIAL_APP_STATE)
    state.workspaces.push({
      id: 'ws-startup',
      path: '/ws-startup',
      name: 'startup',
      worktreesRootPath: '/ws-startup/worktrees',
      repos: [],
      tasks: [
        {
          id: 'task-startup',
          slug: 'startup',
          title: 'Startup',
          repoScopes: {},
          worktrees: [],
          effectiveRootPath: '/ws-startup',
          createdAt: '2026-01-01T00:00:00.000Z',
          status: 'active'
        }
      ],
      detectedUnregistered: [],
      duplicateGroups: [],
      startupContext: 'primary',
      lastTaskId: 'task-startup'
    })
    state.activeWorkspaceId = 'ws-startup'
    state.activeTaskId = 'task-startup'

    await persistNow(state)
    expect((await loadPersistedState()).activeTaskId).toBeUndefined()

    state.workspaces[0].startupContext = 'last'
    await persistNow(state)
    expect((await loadPersistedState()).activeTaskId).toBe('task-startup')
  })
})
