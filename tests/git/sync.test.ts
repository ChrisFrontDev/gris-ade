import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createBranch, listBranches } from '../../src/main/git/branches'
import { commit, stagePaths } from '../../src/main/git/stage'
import { getRepoStatus } from '../../src/main/git/status'
import { fetchRemote, pullRemote, pushRemote, remoteInfo } from '../../src/main/git/sync'
import { git, makeRepoWithBareRemote, type RemoteFixture } from '../fixtures/makeFixture'

describe('sync against a local bare remote', () => {
  let fixture: RemoteFixture

  beforeAll(async () => {
    fixture = await makeRepoWithBareRemote()
  })
  afterAll(async () => {
    await fixture.cleanup()
  })

  async function commitFile(dir: string, name: string, message: string): Promise<void> {
    await writeFile(join(dir, name), `// ${message}\n`)
    await stagePaths(dir, [name])
    await commit(dir, message)
  }

  it('reports the remote and upstream tracking', async () => {
    expect((await remoteInfo(fixture.repo)).remote).toBe('origin')
    const status = await getRepoStatus('r', fixture.repo)
    expect(status.hasUpstream).toBe(true)
    expect(status.ahead).toBe(0)
  })

  it('push moves ahead back to zero', async () => {
    await commitFile(fixture.repo, 'one.ts', 'one')
    expect((await getRepoStatus('r', fixture.repo)).ahead).toBe(1)

    const result = await pushRemote(fixture.repo)
    expect(result.ok).toBe(true)
    expect((await getRepoStatus('r', fixture.repo)).ahead).toBe(0)
  })

  it('push on a new branch classifies NO_UPSTREAM; publish sets tracking', async () => {
    await createBranch(fixture.repo, 'topic', 'main', true)
    const rejected = await pushRemote(fixture.repo)
    expect(rejected).toMatchObject({ ok: false, code: 'NO_UPSTREAM' })

    const published = await pushRemote(fixture.repo, { setUpstream: true, branch: 'topic' })
    expect(published.ok).toBe(true)
    expect((await getRepoStatus('r', fixture.repo)).upstream).toBe('origin/topic')

    await git(fixture.repo, 'switch', 'main')
  })

  it('classifies non-fast-forward push and divergent pull; fetch reveals behind', async () => {
    // someone else pushes to main first
    await git(fixture.dir, 'clone', fixture.bare, 'clone2')
    const clone2 = join(fixture.dir, 'clone2')
    await commitFile(clone2, 'theirs.ts', 'their change')
    await git(clone2, 'push')

    // our diverging commit
    await commitFile(fixture.repo, 'ours.ts', 'our change')
    const push = await pushRemote(fixture.repo)
    expect(push).toMatchObject({ ok: false, code: 'REJECTED_NON_FF' })

    const pull = await pullRemote(fixture.repo)
    expect(pull.ok).toBe(false)
    if (!pull.ok) expect(['NEEDS_MERGE', 'REJECTED_NON_FF']).toContain(pull.code)

    const fetch = await fetchRemote(fixture.repo)
    expect(fetch.ok).toBe(true)
    const status = await getRepoStatus('r', fixture.repo)
    expect(status.ahead).toBe(1)
    expect(status.behind).toBe(1)
  })

  it('pull --ff-only succeeds when we are strictly behind', async () => {
    // drop our divergent commit, keeping the remote's
    await git(fixture.repo, 'reset', '--hard', 'origin/main~1')
    const result = await pullRemote(fixture.repo)
    expect(result.ok).toBe(true)
    const status = await getRepoStatus('r', fixture.repo)
    expect(status.ahead).toBe(0)
    expect(status.behind).toBe(0)
  })

  it('remoteInfo is null for a repo without remotes', async () => {
    await git(fixture.dir, 'init', '-b', 'main', 'lonely')
    expect((await remoteInfo(join(fixture.dir, 'lonely'))).remote).toBeNull()
  })

  it('pull from an explicit branch fast-forwards; remote/ prefix is stripped', async () => {
    // someone lands a feature branch on the remote
    const clone2 = join(fixture.dir, 'clone2')
    await git(clone2, 'switch', '-c', 'feature')
    await commitFile(clone2, 'feat.ts', 'feature work')
    await git(clone2, 'push', '-u', 'origin', 'feature')

    // we are on main and pull that branch in directly
    const result = await pullRemote(fixture.repo, { fromBranch: 'origin/feature' })
    expect(result.ok).toBe(true)
    expect(await git(fixture.repo, 'log', '--oneline', '-1')).toContain('feature work')
  })

  it('pull from a diverged branch stays --ff-only and classifies NEEDS_MERGE', async () => {
    const clone2 = join(fixture.dir, 'clone2')
    await git(clone2, 'switch', 'main')
    await commitFile(clone2, 'theirs2.ts', 'their second change')
    await git(clone2, 'push')
    await commitFile(fixture.repo, 'ours2.ts', 'our second change')

    const result = await pullRemote(fixture.repo, { fromBranch: 'main' })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(['NEEDS_MERGE', 'REJECTED_NON_FF']).toContain(result.code)
    // no silent merge commit was created
    expect(await git(fixture.repo, 'log', '--oneline', '-1')).toContain('our second change')
  })

  it('rejects flag-like branch names without running git', async () => {
    const result = await pullRemote(fixture.repo, { fromBranch: '--all' })
    expect(result).toMatchObject({ ok: false, code: 'OTHER' })
  })

  it('pull from a branch fails cleanly when the repo has no remote', async () => {
    const result = await pullRemote(join(fixture.dir, 'lonely'), { fromBranch: 'main' })
    expect(result).toMatchObject({ ok: false, code: 'OTHER' })
  })

  it('listBranches includeRemotes lists origin/* minus the HEAD pointer', async () => {
    const clone2 = join(fixture.dir, 'clone2') // a true clone, so origin/HEAD exists
    const entries = await listBranches(clone2, { includeRemotes: true })
    const names = entries.map((b) => b.name)
    expect(names).toContain('origin/main')
    expect(names).toContain('main')
    expect(names).not.toContain('origin/HEAD')
    expect(entries.find((b) => b.name === 'origin/main')?.isRemote).toBe(true)
    expect(entries.find((b) => b.name === 'main')?.isRemote).toBeUndefined()

    // default stays local-only
    const local = await listBranches(clone2)
    expect(local.every((b) => !b.isRemote)).toBe(true)
  })
})
