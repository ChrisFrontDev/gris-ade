import { describe, expect, it } from 'vitest'
import { scopedPtyLabel } from '../../src/main/terminal/pty'

describe('scopedPtyLabel', () => {
  it('uses the repo name for repo-scoped terminals', () => {
    expect(scopedPtyLabel({ name: 'my-workspace' }, { name: 'api' })).toBe('api')
  })

  it('uses the workspace name for workspace-root terminals', () => {
    expect(scopedPtyLabel({ name: 'my-workspace' })).toBe('my-workspace')
  })

  it('derives the fallback from the workspace, never a hardcoded literal', () => {
    expect(scopedPtyLabel({ name: 'audit-stream-project' }, undefined)).toBe('audit-stream-project')
  })
})
