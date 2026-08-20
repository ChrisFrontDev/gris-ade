import { rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { listContextDiffs } from '../../src/main/git/contextDiff'
import type { WorkspaceRoot } from '../../src/shared/types'
import { git, makeMonuLikeWorkspace, type MonuLikeFixture } from '../fixtures/makeFixture'

describe('working-context review', () => {
  let fixture: MonuLikeFixture
  let workspace: WorkspaceRoot

  beforeAll(async () => {
    fixture = await makeMonuLikeWorkspace(['repo-a', 'repo-b'])
    const repoA = join(fixture.root, 'repo-a')
    const repoB = join(fixture.root, 'repo-b')

    await writeFile(join(repoA, 'gone.txt'), 'remove me\n')
    await writeFile(join(repoA, 'old-name.txt'), 'rename me\n')
    await git(repoA, 'add', '-A')
    await git(repoA, 'commit', '-m', 'primary review fixtures')
    await git(repoA, 'checkout', '-b', 'feature/direct')
    await writeFile(join(repoA, 'README.md'), '# committed direct work\n')
    await git(repoA, 'add', 'README.md')
    await git(repoA, 'commit', '-m', 'direct commit')
    await rename(join(repoA, 'old-name.txt'), join(repoA, 'new-name.txt'))
    await rm(join(repoA, 'gone.txt'))
    await git(repoA, 'add', '-A')
    await writeFile(join(repoA, 'staged.ts'), 'export const staged = true\n')
    await git(repoA, 'add', 'staged.ts')
    await writeFile(join(repoA, 'untracked.txt'), 'not staged\n')

    await git(repoB, 'checkout', '-b', 'feature/direct-b')
    await writeFile(join(repoB, 'only-b.ts'), 'export const onlyB = true\n')

    workspace = {
      id: 'workspace-review',
      path: fixture.root,
      name: 'review',
      worktreesRootPath: join(fixture.root, 'worktrees'),
      repos: [
        repoRecord('repo-a', repoA),
        repoRecord('repo-b', repoB)
      ],
      tasks: [],
      detectedUnregistered: [],
      duplicateGroups: []
    }
  })

  afterAll(async () => fixture.cleanup())

  it('groups committed and working-copy changes from Primary without mixing repositories', async () => {
    const result = await listContextDiffs(workspace, { kind: 'primary' })
    expect(result.map((entry) => entry.repoId)).toEqual(['repo-a', 'repo-b'])

    const repoA = result[0]
    expect(repoA).toMatchObject({
      overrideKey: 'repo-a',
      recordedBase: 'main',
      target: { workspaceId: 'workspace-review', repoId: 'repo-a' }
    })
    expect(Object.fromEntries(repoA.files.map((file) => [file.path, file.status]))).toMatchObject({
      'README.md': 'modified',
      'gone.txt': 'deleted',
      'new-name.txt': 'renamed',
      'staged.ts': 'added',
      'untracked.txt': 'untracked'
    })

    expect(result[1].files.map((file) => file.path)).toEqual(['only-b.ts'])
  })
})

function repoRecord(id: string, path: string): WorkspaceRoot['repos'][number] {
  return {
    id,
    name: id,
    path,
    relPath: id,
    role: 'other',
    baseBranch: 'main',
    commandProfile: {
      cwdMode: 'repo-root',
      env: {},
      commands: {},
      initSubmodules: false,
      draft: false
    },
    registeredAt: '2026-08-05T00:00:00.000Z'
  }
}
