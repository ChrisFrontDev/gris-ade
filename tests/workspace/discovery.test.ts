import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  discoverRepos,
  groupDuplicates,
  normalizeRemoteUrl
} from '../../src/main/workspace/discovery'
import { git, makeMonuLikeWorkspace, makeRepo, type MonuLikeFixture } from '../fixtures/makeFixture'

describe('normalizeRemoteUrl', () => {
  it('equates ssh and https forms of the same repo', () => {
    expect(normalizeRemoteUrl('git@github.com:Org/Repo.git')).toBe(
      normalizeRemoteUrl('https://github.com/org/repo')
    )
  })
  it('strips protocol, credentials and .git suffix', () => {
    expect(normalizeRemoteUrl('ssh://git@github.com/org/repo.git')).toBe('github.com/org/repo')
  })
})

describe('discoverRepos on a monu-like workspace', () => {
  let fixture: MonuLikeFixture

  beforeAll(async () => {
    fixture = await makeMonuLikeWorkspace(['svc-api', 'svc-web'])

    // a submodule inside svc-api must NOT surface as a candidate
    const submoduleSource = join(fixture.root, '..', `gris-submodule-src-${Date.now()}`)
    await makeRepo(submoduleSource)
    await git(
      join(fixture.root, 'svc-api'),
      '-c',
      'protocol.file.allow=always',
      'submodule',
      'add',
      submoduleSource,
      'vendored'
    )

    // an external linked worktree of svc-web must NOT surface as a candidate
    await git(join(fixture.root, 'svc-web'), 'worktree', 'add', join(fixture.root, 'svc-web-wt'), '-b', 'external-branch')
  })

  afterAll(async () => {
    await fixture.cleanup()
  })

  it('finds gitignored nested repos and their duplicates, and nothing auto-registers', async () => {
    const result = await discoverRepos(fixture.root, join(fixture.root, 'worktrees'))

    expect(result.rootIsRepo).toBe(true)
    const paths = result.detected.map((d) => d.path).sort()
    expect(paths).toEqual(
      [
        join(fixture.root, 'projects', 'svc-api'),
        join(fixture.root, 'projects', 'svc-web'),
        join(fixture.root, 'svc-api'),
        join(fixture.root, 'svc-web')
      ].sort()
    )
  })

  it('groups the duplicate checkouts by normalized remote', async () => {
    const result = await discoverRepos(fixture.root, join(fixture.root, 'worktrees'))
    expect(result.duplicateGroups).toHaveLength(2)
    for (const group of result.duplicateGroups) {
      expect(group.candidates).toHaveLength(2)
    }
  })

  it('marks nested repos as ignored by the parent', async () => {
    const result = await discoverRepos(fixture.root, join(fixture.root, 'worktrees'))
    const svcApi = result.detected.find((d) => d.path === join(fixture.root, 'svc-api'))
    expect(svcApi?.ignoredByParent).toBe(true)
  })

  it('skips submodules and external linked worktrees', async () => {
    const result = await discoverRepos(fixture.root, join(fixture.root, 'worktrees'))
    const names = result.detected.map((d) => d.name)
    expect(names).not.toContain('vendored')
    expect(names).not.toContain('svc-web-wt')
  })

  it('never descends into the worktrees directory', async () => {
    await mkdir(join(fixture.root, 'worktrees'), { recursive: true })
    await makeRepo(join(fixture.root, 'worktrees', 'stray-repo'))
    const result = await discoverRepos(fixture.root, join(fixture.root, 'worktrees'))
    expect(result.detected.map((d) => d.name)).not.toContain('stray-repo')
  })
})

describe('groupDuplicates', () => {
  it('falls back to directory name when there is no remote', () => {
    const groups = groupDuplicates([
      { path: '/a/repo', name: 'repo', ignoredByParent: false },
      { path: '/b/repo', name: 'repo', ignoredByParent: false }
    ])
    expect(groups).toHaveLength(1)
    expect(groups[0].key).toBe('name:repo')
  })
})
