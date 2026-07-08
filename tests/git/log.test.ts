import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { commitFileVersions, commitFiles, listCommits } from '../../src/main/git/log'
import { git, makeRepo } from '../fixtures/makeFixture'

describe('commit history', () => {
  let dir: string
  let repo: string

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'gris-log-'))
    repo = join(dir, 'repo')
    await makeRepo(repo) // "init" commit with README.md
    await writeFile(join(repo, 'a.ts'), 'export const a = 1\n')
    await git(repo, 'add', '-A')
    await git(repo, 'commit', '-m', 'add a')
    await writeFile(join(repo, 'a.ts'), 'export const a = 2\nexport const b = 3\n')
    await git(repo, 'add', '-A')
    await git(repo, 'commit', '-m', 'change a')
  })
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('pages newest-first with limit/skip', async () => {
    const first = await listCommits(repo, { limit: 2, skip: 0 })
    expect(first.map((c) => c.subject)).toEqual(['change a', 'add a'])
    expect(first[0].sha).toMatch(/^[0-9a-f]{40}$/)
    expect(first[0].parents).toHaveLength(1)

    const rest = await listCommits(repo, { limit: 2, skip: 2 })
    expect(rest.map((c) => c.subject)).toEqual(['init'])
    expect(rest[0].parents).toEqual([])
  })

  it('lists a commit\'s files, including the root commit (empty tree diff)', async () => {
    const [head, , root] = await listCommits(repo, { limit: 3, skip: 0 })

    const changed = await commitFiles(repo, head.sha)
    expect(changed).toEqual([
      { path: 'a.ts', status: 'modified', additions: 2, deletions: 1 }
    ])

    const initial = await commitFiles(repo, root.sha)
    expect(initial.map((f) => f.path)).toContain('README.md')
    expect(initial.every((f) => f.status === 'added')).toBe(true)
  })

  it('returns before/after for a commit file; root commits have empty before', async () => {
    const [head, , root] = await listCommits(repo, { limit: 3, skip: 0 })

    const versions = await commitFileVersions(repo, head.sha, 'a.ts')
    expect(versions.before).toBe('export const a = 1\n')
    expect(versions.after).toBe('export const a = 2\nexport const b = 3\n')

    const initial = await commitFileVersions(repo, root.sha, 'README.md')
    expect(initial.before).toBe('')
    expect(initial.after).not.toBe('')
  })

  it('yields an empty history on an unborn HEAD', async () => {
    await git(dir, 'init', '-b', 'main', 'empty')
    expect(await listCommits(join(dir, 'empty'), { limit: 10, skip: 0 })).toEqual([])
  })
})
