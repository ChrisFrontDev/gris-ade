import { realpathSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { checkoutBranch, createBranch, listBranches } from '../../src/main/git/branches'
import { git, makeRepo } from '../fixtures/makeFixture'

describe('branch listing / creation / checkout', () => {
  let dir: string
  let repo: string

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'gris-branches-'))
    repo = join(dir, 'repo')
    await makeRepo(repo)
  })
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('creates a branch without switching', async () => {
    await createBranch(repo, 'feature', undefined, false)
    const branches = await listBranches(repo)
    expect(branches.map((b) => b.name).sort()).toEqual(['feature', 'main'])
    expect(branches.find((b) => b.name === 'main')?.isHead).toBe(true)
    expect(branches.find((b) => b.name === 'feature')?.isHead).toBe(false)
  })

  it('creates and switches in one step', async () => {
    await createBranch(repo, 'feature-2', 'main', true)
    const branches = await listBranches(repo)
    expect(branches.find((b) => b.name === 'feature-2')?.isHead).toBe(true)
  })

  it('switches back to an existing branch', async () => {
    await checkoutBranch(repo, 'main')
    expect((await git(repo, 'branch', '--show-current')).trim()).toBe('main')
  })

  it('marks branches held by another worktree and refuses checkout with a friendly error', async () => {
    await git(repo, 'worktree', 'add', join(dir, 'wt-feature'), 'feature')

    const branches = await listBranches(repo)
    const feature = branches.find((b) => b.name === 'feature')
    expect(feature?.checkedOutAt).toContain('wt-feature')
    // git prints physical paths — compare canonically (/var vs /private/var)
    const mainCheckout = branches.find((b) => b.name === 'main')?.checkedOutAt
    expect(mainCheckout && realpathSync(mainCheckout)).toBe(realpathSync(repo))

    await expect(checkoutBranch(repo, 'feature')).rejects.toThrow(
      /checked out in another worktree.*one checkout per branch/s
    )
  })
})
