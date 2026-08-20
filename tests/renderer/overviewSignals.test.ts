import { describe, expect, it } from 'vitest'
import type { RepoGitStatus, WorkspaceRoot } from '@shared/types'
import {
  overviewAttentionItems,
  overviewTestOutcomes,
  showDetectedSection
} from '../../src/renderer/src/lib/overviewSignals'

function repo(id: string): {
  id: string
  name: string
  path: string
  relPath: string
  role: 'other'
  baseBranch: string
  commandProfile: WorkspaceRoot['repos'][number]['commandProfile']
  registeredAt: string
} {
  return {
    id,
    name: id,
    path: `/ws/${id}`,
    relPath: id,
    role: 'other',
    baseBranch: 'main',
    commandProfile: { cwdMode: 'worktree', env: {}, commands: {}, initSubmodules: false, draft: true },
    registeredAt: ''
  }
}

function workspace(repos: string[] = ['api', 'web']): WorkspaceRoot {
  return {
    id: 'ws',
    path: '/ws',
    name: 'ws',
    worktreesRootPath: '/ws/worktrees',
    repos: repos.map(repo),
    tasks: [],
    detectedUnregistered: [],
    duplicateGroups: []
  }
}

function status(repoId: string, patch: Partial<RepoGitStatus> = {}): RepoGitStatus {
  return {
    repoId,
    branch: 'main',
    detached: false,
    headSha: 'abc',
    dirty: false,
    staged: [],
    unstaged: [],
    untracked: [],
    upstream: 'origin/main',
    hasUpstream: true,
    ahead: 0,
    behind: 0,
    conflicted: [],
    ...patch
  }
}

const EMPTY = { gitStatus: {}, gitStatusErrors: {}, pendingRemoteOps: [] }

describe('overviewAttentionItems', () => {
  it('returns nothing for a quiet workspace (section hides)', () => {
    const ws = workspace()
    expect(
      overviewAttentionItems(ws, {
        ...EMPTY,
        gitStatus: { api: status('api'), web: status('web') }
      })
    ).toEqual([])
  })

  it('reports status errors first, with the message attached', () => {
    const ws = workspace()
    const items = overviewAttentionItems(ws, {
      ...EMPTY,
      gitStatus: { api: status('api', { dirty: true, unstaged: ['a.ts'] }) },
      gitStatusErrors: { web: 'fatal: not a git repository' }
    })
    expect(items[0]).toEqual({
      kind: 'status-error',
      repoId: 'web',
      repoName: 'web',
      message: 'fatal: not a git repository'
    })
    expect(items.some((i) => i.kind === 'dirty')).toBe(true)
  })

  it('counts only this workspace’s pending remote ops, ahead of dirty repos', () => {
    const ws = workspace()
    const items = overviewAttentionItems(ws, {
      ...EMPTY,
      gitStatus: { api: status('api', { dirty: true, untracked: ['x'] }) },
      pendingRemoteOps: [
        { workspaceId: 'ws', scope: { kind: 'primary' }, ts: '', command: 'git push', cwd: '/ws' },
        { workspaceId: 'other', scope: { kind: 'primary' }, ts: '', command: 'git push', cwd: '/x' }
      ]
    })
    expect(items[0]).toEqual({ kind: 'approval', count: 1 })
    expect(items[1]?.kind).toBe('dirty')
  })

  it('counts staged + unstaged + untracked as changed files', () => {
    const ws = workspace(['api'])
    const items = overviewAttentionItems(ws, {
      ...EMPTY,
      gitStatus: {
        api: status('api', { dirty: true, staged: ['a'], unstaged: ['b'], untracked: ['c', 'd'] })
      }
    })
    expect(items).toEqual([{ kind: 'dirty', repoId: 'api', repoName: 'api', changed: 4 }])
  })

  it('reports unpushed commits without marking the repo dirty', () => {
    const ws = workspace(['api'])
    const items = overviewAttentionItems(ws, {
      ...EMPTY,
      gitStatus: { api: status('api', { ahead: 2 }) }
    })
    expect(items).toEqual([{ kind: 'unpushed', repoId: 'api', repoName: 'api', ahead: 2 }])
  })
})

describe('showDetectedSection', () => {
  it('is visible while no repos are registered, even with nothing detected', () => {
    expect(showDetectedSection({ repos: [], detectedUnregistered: [] })).toBe(true)
    expect(
      showDetectedSection({
        repos: [],
        detectedUnregistered: [{ path: '/ws/api', name: 'api', ignoredByParent: true }]
      })
    ).toBe(true)
  })

  it('self-dismisses the moment any repo is registered', () => {
    const ws = workspace(['api'])
    expect(showDetectedSection({ repos: ws.repos, detectedUnregistered: [] })).toBe(false)
  })
})

describe('overviewTestOutcomes', () => {
  it('lists only repos with a real outcome; not-run is absence of signal', () => {
    const ws = workspace(['api', 'web', 'docs'])
    expect(
      overviewTestOutcomes(ws, { api: 'passed', web: 'failed', docs: 'not-run' })
    ).toEqual([
      { repoId: 'api', repoName: 'api', outcome: 'passed' },
      { repoId: 'web', repoName: 'web', outcome: 'failed' }
    ])
  })

  it('is empty when nothing ran', () => {
    expect(overviewTestOutcomes(workspace(), {})).toEqual([])
  })
})
