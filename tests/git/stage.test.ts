import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { commit, stagePaths, unstagePaths } from '../../src/main/git/stage'
import { getRepoStatus } from '../../src/main/git/status'
import { git, makeRepo } from '../fixtures/makeFixture'

describe('stage / unstage / commit', () => {
  let dir: string
  let repo: string

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'gris-stage-'))
    repo = join(dir, 'repo')
    await makeRepo(repo)
  })
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('stages and unstages a file, visible in status', async () => {
    await writeFile(join(repo, 'a.ts'), 'export {}\n')
    await stagePaths(repo, ['a.ts'])
    expect((await getRepoStatus('r', repo)).staged).toEqual(['a.ts'])

    await unstagePaths(repo, ['a.ts'])
    const status = await getRepoStatus('r', repo)
    expect(status.staged).toEqual([])
    expect(status.untracked).toEqual(['a.ts'])
  })

  it('commits staged work and returns the new sha', async () => {
    await stagePaths(repo, ['a.ts'])
    const { sha } = await commit(repo, 'add a.ts')
    expect(sha).toMatch(/^[0-9a-f]{40}$/)
    expect((await getRepoStatus('r', repo)).dirty).toBe(false)
    expect((await git(repo, 'log', '-1', '--format=%s')).trim()).toBe('add a.ts')
  })

  it('refuses a commit with nothing staged', async () => {
    await expect(commit(repo, 'nope')).rejects.toThrow(/Nothing staged/)
  })

  it('refuses an empty commit message', async () => {
    await expect(commit(repo, '   ')).rejects.toThrow(/message is empty/)
  })

  it('amend rewrites the last commit', async () => {
    const before = (await git(repo, 'rev-parse', 'HEAD')).trim()
    const { sha } = await commit(repo, 'add a.ts (amended)', { amend: true })
    expect(sha).not.toBe(before)
    expect((await git(repo, 'log', '-1', '--format=%s')).trim()).toBe('add a.ts (amended)')
    expect((await git(repo, 'rev-list', '--count', 'HEAD')).trim()).toBe('2')
  })

  it('unstages on an unborn HEAD via rm --cached', async () => {
    const fresh = join(dir, 'fresh')
    await git(dir, 'init', '-b', 'main', 'fresh')
    await writeFile(join(fresh, 'first.ts'), 'export {}\n')
    await stagePaths(fresh, ['first.ts'])
    expect((await getRepoStatus('r', fresh)).staged).toEqual(['first.ts'])

    await unstagePaths(fresh, ['first.ts'])
    const status = await getRepoStatus('r', fresh)
    expect(status.staged).toEqual([])
    expect(status.untracked).toEqual(['first.ts'])
  })
})
