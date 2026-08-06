import { describe, expect, it } from 'vitest'
import type { RepoGitStatus } from '@shared/types'
import { repoStatusView } from '../../src/renderer/src/lib/repoStatusView'

const STATUS: RepoGitStatus = {
  repoId: 'r1',
  branch: 'main',
  detached: false,
  headSha: 'abc123',
  dirty: false,
  staged: [],
  unstaged: [],
  untracked: [],
  upstream: null,
  hasUpstream: false,
  ahead: 0,
  behind: 0,
  conflicted: []
}

describe('repoStatusView', () => {
  it('reports loading while neither status nor error exists', () => {
    expect(repoStatusView(undefined, undefined)).toEqual({ kind: 'loading' })
  })

  it('reports ready with a live status', () => {
    expect(repoStatusView(STATUS, undefined)).toEqual({ kind: 'ready', status: STATUS })
  })

  it('lets an error win over a missing status (no eternal loading…)', () => {
    expect(repoStatusView(undefined, 'fatal: not a git repository')).toEqual({
      kind: 'error',
      message: 'fatal: not a git repository'
    })
  })

  it('lets an error win even if a stale status is still around', () => {
    expect(repoStatusView(STATUS, 'boom').kind).toBe('error')
  })
})
