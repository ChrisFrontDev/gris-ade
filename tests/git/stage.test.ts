import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { commit, discardPaths, stagePaths, unstagePaths } from '../../src/main/git/stage'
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

  it('discard restores a modified tracked file (even when partially staged)', async () => {
    const original = await readFile(join(repo, 'a.ts'), 'utf8')
    await writeFile(join(repo, 'a.ts'), 'export const changed = true\n')
    await stagePaths(repo, ['a.ts'])
    await writeFile(join(repo, 'a.ts'), 'export const changedAgain = true\n')

    await discardPaths(repo, ['a.ts'])
    expect(await readFile(join(repo, 'a.ts'), 'utf8')).toBe(original)
    expect((await getRepoStatus('r', repo)).dirty).toBe(false)
  })

  it('discard restores a file deleted from the working tree', async () => {
    await rm(join(repo, 'a.ts'))
    expect((await getRepoStatus('r', repo)).unstaged).toEqual(['a.ts'])

    await discardPaths(repo, ['a.ts'])
    expect(existsSync(join(repo, 'a.ts'))).toBe(true)
    expect((await getRepoStatus('r', repo)).dirty).toBe(false)
  })

  it('discard deletes untracked and newly-staged files', async () => {
    await writeFile(join(repo, 'untracked.ts'), 'export {}\n')
    await writeFile(join(repo, 'added.ts'), 'export {}\n')
    await stagePaths(repo, ['added.ts'])

    await discardPaths(repo, ['untracked.ts', 'added.ts'])
    expect(existsSync(join(repo, 'untracked.ts'))).toBe(false)
    expect(existsSync(join(repo, 'added.ts'))).toBe(false)
    expect((await getRepoStatus('r', repo)).dirty).toBe(false)
  })

  it('status lists all-untracked directories per file; discard still accepts dir/ pathspecs', async () => {
    await mkdir(join(repo, '.claude'))
    await writeFile(join(repo, '.claude', 'settings.json'), '{}\n')
    await writeFile(join(repo, '.claude', 'nested.md'), '# x\n')
    // --untracked-files=all: individual files, never a collapsed "dir/" row
    const status = await getRepoStatus('r', repo)
    expect(status.untracked).toContain('.claude/settings.json')
    expect(status.untracked).toContain('.claude/nested.md')

    // the git layer still handles a directory pathspec (callers may batch)
    await discardPaths(repo, ['.claude/'])
    expect(existsSync(join(repo, '.claude'))).toBe(false)
    expect((await getRepoStatus('r', repo)).dirty).toBe(false)
  })

  it('discard never rm -rfs a directory pathspec containing tracked files', async () => {
    await mkdir(join(repo, 'src'))
    await writeFile(join(repo, 'src', 'tracked.ts'), 'export {}\n')
    await stagePaths(repo, ['src/tracked.ts'])
    await commit(repo, 'add src/tracked.ts')
    await writeFile(join(repo, 'src', 'tracked.ts'), 'export const changed = true\n')

    // a directory path with tracked content must land on the restore path
    // (git restore), never on the recursive-delete path
    await discardPaths(repo, ['src/'])
    expect(existsSync(join(repo, 'src', 'tracked.ts'))).toBe(true)
    expect(await readFile(join(repo, 'src', 'tracked.ts'), 'utf8')).toBe('export {}\n')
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
