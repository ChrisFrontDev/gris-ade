import { describe, expect, it } from 'vitest'
import type { WorkspaceRoot } from '../../src/shared/types'
import { resolveOwner } from '../../src/main/workspace/ownership'

function workspace(): WorkspaceRoot {
  return {
    id: 'ws',
    path: '/ws',
    name: 'ws',
    worktreesRootPath: '/ws/worktrees',
    rootRepoId: 'root-repo',
    repos: [
      {
        id: 'root-repo',
        name: 'ws',
        path: '/ws',
        relPath: '.',
        role: 'root',
        baseBranch: 'main',
        commandProfile: { cwdMode: 'worktree', env: {}, commands: {}, initSubmodules: false, draft: true },
        registeredAt: ''
      },
      {
        id: 'svc-api',
        name: 'svc-api',
        path: '/ws/svc-api',
        relPath: 'svc-api',
        role: 'backend',
        baseBranch: 'main',
        commandProfile: { cwdMode: 'worktree', env: {}, commands: {}, initSubmodules: false, draft: true },
        registeredAt: ''
      }
    ],
    tasks: [
      {
        id: 't1',
        slug: 'add-sso',
        title: 'Add SSO',
        repoScopes: { 'svc-api': 'in-scope' },
        worktrees: [
          {
            id: 'wt1',
            repoId: 'svc-api',
            path: '/ws/worktrees/add-sso/svc-api',
            branch: 'task/add-sso',
            origin: 'created',
            setupState: 'ready'
          }
        ],
        effectiveRootPath: '/ws',
        createdAt: '',
        status: 'active'
      }
    ],
    detectedUnregistered: [
      { path: '/ws/projects/svc-api', name: 'svc-api', ignoredByParent: true }
    ],
    duplicateGroups: []
  }
}

describe('resolveOwner', () => {
  const ws = workspace()

  it('attributes files below a nested repo to that repo, not the root repo', () => {
    expect(resolveOwner('/ws/svc-api/backend/index.ts', ws)).toEqual({
      kind: 'registered',
      repoId: 'svc-api'
    })
  })

  it('attributes root-level files to the root repo', () => {
    expect(resolveOwner('/ws/docker-compose.yml', ws)).toEqual({
      kind: 'registered',
      repoId: 'root-repo'
    })
  })

  it('treats detected-but-unregistered repos as protected boundaries', () => {
    expect(resolveOwner('/ws/projects/svc-api/src/app.ts', ws)).toEqual({
      kind: 'unregistered-protected',
      repoPath: '/ws/projects/svc-api'
    })
  })

  it('attributes task worktree files to the worktree repo', () => {
    expect(resolveOwner('/ws/worktrees/add-sso/svc-api/index.ts', ws)).toEqual({
      kind: 'registered',
      repoId: 'svc-api'
    })
  })

  it('does not match sibling paths that share a name prefix', () => {
    expect(resolveOwner('/ws/svc-api-docs/readme.md', ws)).toEqual({
      kind: 'registered',
      repoId: 'root-repo'
    })
  })

  it('reports paths outside the workspace as outside', () => {
    expect(resolveOwner('/elsewhere/file.ts', ws)).toEqual({ kind: 'outside' })
  })

  it('falls back to workspace-root when the root repo is not registered', () => {
    const noRoot = { ...ws, rootRepoId: undefined, repos: ws.repos.filter((r) => r.id !== 'root-repo') }
    expect(resolveOwner('/ws/docker-compose.yml', noRoot)).toEqual({ kind: 'workspace-root' })
  })
})
