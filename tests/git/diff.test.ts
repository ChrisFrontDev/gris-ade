import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fileVersions, listChangedFiles } from '../../src/main/git/diff'
import { git, makeMonuLikeWorkspace, type MonuLikeFixture } from '../fixtures/makeFixture'

describe('diff layer', () => {
  let fixture: MonuLikeFixture
  let worktree: string

  beforeAll(async () => {
    fixture = await makeMonuLikeWorkspace(['svc-api'])
    const repo = join(fixture.root, 'svc-api')

    // a file that exists on the BASE ref, so deleting it in the worktree is
    // a net deletion (a file created and deleted on the branch nets to zero)
    await writeFile(join(repo, 'gone.txt'), 'bye\n')
    await git(repo, 'add', 'gone.txt')
    await git(repo, 'commit', '-m', 'add gone on main')

    worktree = join(fixture.root, 'worktrees', 'diff-task', 'svc-api')
    await git(repo, 'worktree', 'add', '-b', 'task/diff-task', worktree, 'main')

    // committed change on the task branch
    await writeFile(join(worktree, 'README.md'), '# changed on branch\n')
    await git(worktree, 'add', '-A')
    await git(worktree, 'commit', '-m', 'change readme')
    // uncommitted change
    await writeFile(join(worktree, 'app.ts'), 'export const app = 1\n')
    await git(worktree, 'add', 'app.ts')
    await git(worktree, 'commit', '-m', 'add app')
    await writeFile(join(worktree, 'app.ts'), 'export const app = 2\n')
    // untracked file
    await writeFile(join(worktree, 'notes.txt'), 'scratch\n')
    // delete a base-ref file in the working tree
    await rm(join(worktree, 'gone.txt'))
  })

  afterAll(async () => {
    await fixture.cleanup()
  })

  it('lists committed, uncommitted, untracked and deleted changes vs the base ref', async () => {
    const files = await listChangedFiles(worktree, 'main')
    const byPath = Object.fromEntries(files.map((f) => [f.path, f]))

    expect(byPath['README.md'].status).toBe('modified') // committed on branch
    expect(byPath['app.ts'].status).toBe('added') // committed then edited
    expect(byPath['notes.txt'].status).toBe('untracked')
    expect(byPath['gone.txt'].status).toBe('deleted')
  })

  it('returns before/after versions spanning committed + working tree state', async () => {
    const readme = await fileVersions(worktree, 'main', 'README.md')
    expect(readme.before).toContain('# svc-api') // original main content
    expect(readme.after).toBe('# changed on branch\n')

    const app = await fileVersions(worktree, 'main', 'app.ts')
    expect(app.before).toBe('') // did not exist on main
    expect(app.after).toBe('export const app = 2\n') // working-tree version, not last commit

    const gone = await fileVersions(worktree, 'main', 'gone.txt')
    expect(gone.after).toBe('') // deleted in working tree
  })

  it('never mixes repos: a second worktree lists only its own changes', async () => {
    const other = await makeMonuLikeWorkspace(['svc-b'])
    try {
      const repoB = join(other.root, 'svc-b')
      const wtB = join(other.root, 'worktrees', 't', 'svc-b')
      await git(repoB, 'worktree', 'add', '-b', 'task/t', wtB, 'main')
      await writeFile(join(wtB, 'only-b.ts'), 'export {}\n')

      const filesB = await listChangedFiles(wtB, 'main')
      expect(filesB.map((f) => f.path)).toEqual(['only-b.ts'])
    } finally {
      await other.cleanup()
    }
  })
})
