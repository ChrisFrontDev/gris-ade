import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { getRepoStatus, parsePorcelainV2 } from '../../src/main/git/status'
import { git, makeMonuLikeWorkspace, type MonuLikeFixture } from '../fixtures/makeFixture'

describe('parsePorcelainV2', () => {
  it('parses a clean repo on a branch', () => {
    const out = ['# branch.oid abc123', '# branch.head main', ''].join('\n')
    const status = parsePorcelainV2('r', out)
    expect(status).toMatchObject({ branch: 'main', detached: false, dirty: false, headSha: 'abc123' })
  })

  it('parses detached HEAD', () => {
    const out = ['# branch.oid abc123', '# branch.head (detached)', ''].join('\n')
    const status = parsePorcelainV2('r', out)
    expect(status).toMatchObject({ branch: null, detached: true })
  })

  it('separates staged, unstaged and untracked entries', () => {
    const out = [
      '# branch.oid abc123',
      '# branch.head main',
      '1 M. N... 100644 100644 100644 111 222 staged-only.ts',
      '1 .M N... 100644 100644 100644 111 222 unstaged-only.ts',
      '1 MM N... 100644 100644 100644 111 222 both.ts',
      '? new-file.ts',
      ''
    ].join('\n')
    const status = parsePorcelainV2('r', out)
    expect(status.staged).toEqual(['staged-only.ts', 'both.ts'])
    expect(status.unstaged).toEqual(['unstaged-only.ts', 'both.ts'])
    expect(status.untracked).toEqual(['new-file.ts'])
    expect(status.dirty).toBe(true)
  })

  it('parses rename entries to the new path', () => {
    const out = [
      '# branch.oid abc123',
      '# branch.head main',
      '2 R. N... 100644 100644 100644 111 222 R100 new-name.ts\told-name.ts',
      ''
    ].join('\n')
    expect(parsePorcelainV2('r', out).staged).toEqual(['new-name.ts'])
  })
})

describe('getRepoStatus against a real repo', () => {
  let fixture: MonuLikeFixture

  beforeAll(async () => {
    fixture = await makeMonuLikeWorkspace(['svc-api'])
  })
  afterAll(async () => {
    await fixture.cleanup()
  })

  it('reports clean then dirty then detached', async () => {
    const repo = join(fixture.root, 'svc-api')

    expect((await getRepoStatus('r', repo)).dirty).toBe(false)

    await writeFile(join(repo, 'new.ts'), 'export {}\n')
    const dirty = await getRepoStatus('r', repo)
    expect(dirty.dirty).toBe(true)
    expect(dirty.untracked).toEqual(['new.ts'])

    await git(repo, 'checkout', '--detach')
    expect((await getRepoStatus('r', repo)).detached).toBe(true)
  })
})
