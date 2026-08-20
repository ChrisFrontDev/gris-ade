import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { INITIAL_APP_STATE, type RepositoryRecord, type WorkspaceRoot } from '@shared/types'
import { getState, replaceState } from '../../src/main/store'
import { refreshGitStatus } from '../../src/main/workspace/registry'
import { makeRepo } from '../fixtures/makeFixture'

/**
 * refreshGitStatus runs against real git repos (never mocked): a good repo
 * lands live status progressively, a repo whose status fails records an
 * error and loses any stale entry — failures never read as 'loading…'.
 */

let dir: string

function repoRecord(id: string, path: string): RepositoryRecord {
  return {
    id,
    name: id,
    path,
    relPath: id,
    role: 'other',
    baseBranch: 'main',
    commandProfile: { cwdMode: 'worktree', env: {}, commands: {}, initSubmodules: false, draft: true },
    registeredAt: new Date().toISOString()
  }
}

function workspace(repos: RepositoryRecord[]): WorkspaceRoot {
  return {
    id: 'ws',
    path: dir,
    name: 'ws',
    worktreesRootPath: join(dir, 'worktrees'),
    repos,
    tasks: [],
    detectedUnregistered: [],
    duplicateGroups: []
  }
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'gris-refresh-'))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('refreshGitStatus', () => {
  it('lands live status for a healthy repo', async () => {
    const good = join(dir, 'good')
    await makeRepo(good)
    replaceState({ ...structuredClone(INITIAL_APP_STATE), workspaces: [workspace([repoRecord('good', good)])] })

    await refreshGitStatus('ws')

    const state = getState()
    expect(state.gitStatus.good?.branch).toBe('main')
    expect(state.gitStatus.good?.dirty).toBe(false)
    expect(state.gitStatusErrors.good).toBeUndefined()
  })

  it('records an error for a repo whose status fails, without a status entry', async () => {
    const broken = join(dir, 'broken')
    await mkdir(broken) // a plain directory — 'git status' fails here
    const good = join(dir, 'good')
    await makeRepo(good)
    replaceState({
      ...structuredClone(INITIAL_APP_STATE),
      workspaces: [workspace([repoRecord('good', good), repoRecord('broken', broken)])]
    })

    await refreshGitStatus('ws')

    const state = getState()
    expect(state.gitStatus.good?.branch).toBe('main')
    expect(state.gitStatus.broken).toBeUndefined()
    expect(state.gitStatusErrors.broken).toBeTypeOf('string')
    expect(state.gitStatusErrors.broken.length).toBeGreaterThan(0)
  })

  it('drops a stale status entry when a previously healthy repo starts failing', async () => {
    const good = join(dir, 'good')
    await makeRepo(good)
    replaceState({ ...structuredClone(INITIAL_APP_STATE), workspaces: [workspace([repoRecord('good', good)])] })
    await refreshGitStatus('ws')
    expect(getState().gitStatus.good).toBeDefined()

    // the repo vanishes from disk between refreshes
    await rm(good, { recursive: true, force: true })
    await refreshGitStatus('ws')

    const state = getState()
    expect(state.gitStatus.good).toBeUndefined()
    expect(state.gitStatusErrors.good).toBeTypeOf('string')
  })

  it('clears a recorded error once the repo recovers', async () => {
    const flaky = join(dir, 'flaky')
    await mkdir(flaky)
    replaceState({ ...structuredClone(INITIAL_APP_STATE), workspaces: [workspace([repoRecord('flaky', flaky)])] })
    await refreshGitStatus('ws')
    expect(getState().gitStatusErrors.flaky).toBeTypeOf('string')

    await makeRepo(flaky)
    await refreshGitStatus('ws')

    const state = getState()
    expect(state.gitStatusErrors.flaky).toBeUndefined()
    expect(state.gitStatus.flaky?.branch).toBe('main')
  })
})
