import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { getState, replaceState } from '../../src/main/store'
import { INITIAL_APP_STATE } from '../../src/shared/types'
import { addWorkspace, registerRepo } from '../../src/main/workspace/registry'
import { createTask } from '../../src/main/tasks/tasks'
import { renderClaudeSettings } from '../../src/main/agents/permissions'
import { makeMonuLikeWorkspace, type MonuLikeFixture } from '../fixtures/makeFixture'

describe('agent boundary file generation', () => {
  let fixture: MonuLikeFixture
  let workspaceId: string
  let apiRepoId: string
  let apiWorktree: string

  beforeAll(async () => {
    replaceState(structuredClone(INITIAL_APP_STATE))
    fixture = await makeMonuLikeWorkspace(['svc-api', 'svc-web'])
    workspaceId = await addWorkspace(fixture.root)
    await registerRepo(workspaceId, fixture.root, 'root')
    apiRepoId = await registerRepo(workspaceId, join(fixture.root, 'svc-api'), 'backend')
    await registerRepo(workspaceId, join(fixture.root, 'svc-web'), 'frontend')

    await createTask(workspaceId, 'Gen', 'gen', [
      { repoId: apiRepoId, branch: 'task/gen', baseRef: 'main', action: 'create' }
    ])
    apiWorktree = join(fixture.root, 'worktrees', 'gen', 'svc-api')
  })

  afterAll(async () => {
    await fixture.cleanup()
  })

  it('writes CLAUDE.md and AGENTS.md with identical boundary content into the worktree', async () => {
    const claude = await readFile(join(apiWorktree, 'CLAUDE.md'), 'utf8')
    const agents = await readFile(join(apiWorktree, 'AGENTS.md'), 'utf8')
    expect(claude).toBe(agents)

    // where the agent is
    expect(claude).toContain('svc-api')
    expect(claude).toContain('task/gen')
    // the full repo table with scopes
    expect(claude).toContain('| svc-web |')
    expect(claude).toContain('out-of-scope')
    // protected boundaries: the unregistered projects/* duplicates
    expect(claude).toContain(join(fixture.root, 'projects', 'svc-api'))
    // prohibitions
    expect(claude).toMatch(/NEVER run `git push`/)
  })

  it('writes .claude/settings.json denying remote git ops and protected paths', async () => {
    const raw = await readFile(join(apiWorktree, '.claude', 'settings.json'), 'utf8')
    const settings = JSON.parse(raw) as { permissions: { deny: string[] } }
    const deny = settings.permissions.deny
    expect(deny).toContain('Bash(git push*)')
    expect(deny).toContain('Bash(git rebase*)')
    expect(deny).toContain('Bash(gh pr create*)')
    expect(deny.some((d) => d.includes(join(fixture.root, 'projects', 'svc-api')))).toBe(true)
    // other repos' primary checkouts are edit-denied from this worktree
    expect(deny.some((d) => d.startsWith('Edit(') && d.includes('svc-web'))).toBe(true)
  })

  it('renderClaudeSettings produces valid JSON for any workspace shape', () => {
    const workspace = getState().workspaces.find((w) => w.id === workspaceId)!
    const task = workspace.tasks[0]
    const json = renderClaudeSettings(workspace, task.worktrees[0])
    expect(() => JSON.parse(json)).not.toThrow()
  })
})
