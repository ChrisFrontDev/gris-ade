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
      taskId: 't',
      repoId: 'r1',
      worktreeId: 'wt1',
      agent: 'claude',
      status: 'running',
      startedAt: new Date().toISOString()
    })
    state.pendingRemoteOps.push({
      workspaceId: 'w',
      taskId: 't',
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

  it('state files written before openTargets existed load with an empty list', async () => {
    const state = structuredClone(INITIAL_APP_STATE) as Partial<AppState>
    delete state.openTargets
    await persistNow(state as AppState)

    const loaded = await loadPersistedState()
    expect(loaded.openTargets).toEqual([])
  })
})
