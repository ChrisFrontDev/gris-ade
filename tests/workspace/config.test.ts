import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readWorkspaceConfig } from '../../src/main/workspace/config'

describe('readWorkspaceConfig', () => {
  let dir: string

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'gris-config-'))
  })
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('reads the real .worktree-manager.json shape, ignoring fields it does not own', async () => {
    // shape copied from the external worktree-manager tool's real output
    await writeFile(
      join(dir, '.worktree-manager.json'),
      JSON.stringify({
        name: 'monu-projects',
        worktrees_dir: 'worktrees',
        projects: [
          {
            name: 'debt-tracker-monu',
            base_branch: 'main',
            test_branch: 'develop',
            merge_strategy: 'merge',
            linked_folders: [],
            commit_prefix_index: 3,
            git_user_name: null,
            git_user_email: null,
            tags: []
          }
        ],
        linked_workspace_items: [],
        uat_branch: 'uat',
        archived_worktrees: [],
        worktree_colors: {},
        tags: []
      })
    )

    const config = await readWorkspaceConfig(dir)
    expect(config).toEqual({
      name: 'monu-projects',
      worktreesDir: 'worktrees',
      projects: [{ name: 'debt-tracker-monu', baseBranch: 'main' }]
    })
  })

  it('applies defaults for missing fields and skips malformed project entries', async () => {
    await writeFile(
      join(dir, '.worktree-manager.json'),
      JSON.stringify({ projects: [{ name: 'a' }, { nope: true }, 'junk'] })
    )
    const config = await readWorkspaceConfig(dir)
    expect(config?.worktreesDir).toBe('worktrees')
    expect(config?.projects).toEqual([{ name: 'a', baseBranch: 'main' }])
  })

  it('returns null when the file is missing or invalid JSON', async () => {
    await writeFile(join(dir, '.worktree-manager.json'), '{ not json')
    expect(await readWorkspaceConfig(dir)).toBeNull()
    expect(await readWorkspaceConfig('/nonexistent-dir-xyz')).toBeNull()
  })
})
