import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { getState, replaceState } from '../../src/main/store'
import { INITIAL_APP_STATE } from '../../src/shared/types'
import { addWorkspace, registerRepo } from '../../src/main/workspace/registry'
import { createTask } from '../../src/main/tasks/tasks'
import { git, makeMonuLikeWorkspace, type MonuLikeFixture } from '../fixtures/makeFixture'

const USER_AGENTS_MD = '# My working agreements\n\n- do not reintroduce hardcoded prices\n'
const USER_CLAUDE_MD = '# My claude instructions\n\n- prefer small diffs\n'

describe('agent enforcement file generation', () => {
  let fixture: MonuLikeFixture
  let workspaceId: string
  let apiRepoId: string
  let apiWorktree: string

  beforeAll(async () => {
    replaceState(structuredClone(INITIAL_APP_STATE))
    fixture = await makeMonuLikeWorkspace(['svc-api', 'svc-web'])

    // the user's OWN instruction files, committed in the repo — gris-ade
    // overwrote these once (real bug); they must survive task creation
    const apiRepo = join(fixture.root, 'svc-api')
    await writeFile(join(apiRepo, 'AGENTS.md'), USER_AGENTS_MD)
    await writeFile(join(apiRepo, 'CLAUDE.md'), USER_CLAUDE_MD)
    await git(apiRepo, 'add', '-A')
    await git(apiRepo, 'commit', '-m', 'add my agent instructions')

    workspaceId = await addWorkspace(fixture.root)
    await registerRepo(workspaceId, fixture.root, 'root')
    apiRepoId = await registerRepo(workspaceId, join(fixture.root, 'svc-api'), 'backend')
    await registerRepo(workspaceId, join(fixture.root, 'svc-web'), 'frontend')

    const taskId = await createTask(workspaceId, 'Gen', 'gen', [
      { repoId: apiRepoId, branch: 'task/gen', baseRef: 'main', action: 'create' }
    ])
    const workspace = getState().workspaces.find((candidate) => candidate.id === workspaceId)!
    apiWorktree = workspace.tasks.find((task) => task.id === taskId)!.worktrees[0].path
  })

  afterAll(async () => {
    await fixture.cleanup()
  })

  it('NEVER creates or modifies CLAUDE.md / AGENTS.md — the user\'s files survive verbatim', async () => {
    expect(await readFile(join(apiWorktree, 'AGENTS.md'), 'utf8')).toBe(USER_AGENTS_MD)
    expect(await readFile(join(apiWorktree, 'CLAUDE.md'), 'utf8')).toBe(USER_CLAUDE_MD)

    // task creation writes NO agent files at all — the worktree starts clean
    const status = await git(apiWorktree, 'status', '--porcelain')
    expect(status.split('\n').filter(Boolean)).toEqual([])
  })

  it('does not invent instruction files in repos that have none', () => {
    // Task creation does not invent provider instruction files in Primary either.
    expect(existsSync(join(fixture.root, 'CLAUDE.md'))).toBe(false)
    expect(existsSync(join(fixture.root, 'AGENTS.md'))).toBe(false)
  })

  it('does not generate .claude/settings.json — enforcement is shim-only', () => {
    expect(existsSync(join(apiWorktree, '.claude'))).toBe(false)
  })
})
