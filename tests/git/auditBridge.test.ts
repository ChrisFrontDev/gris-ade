import { readFile, rm, writeFile } from 'node:fs/promises'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditDir } from '../../src/main/commands/audit'
import { registerGitAudit } from '../../src/main/git/auditBridge'
import { runGit } from '../../src/main/git/exec'
import { replaceState } from '../../src/main/store'
import { INITIAL_APP_STATE } from '../../src/shared/types'
import { git, makeRepo } from '../fixtures/makeFixture'

const globalAudit = join(auditDir(), 'global.jsonl')

async function auditLines(): Promise<string[]> {
  const raw = await readFile(globalAudit, 'utf8').catch(() => '')
  return raw.split('\n').filter(Boolean)
}

/** appendAudit is fire-and-forget from the listener — wait for the line to land */
async function waitForLine(marker: string): Promise<string | undefined> {
  for (let i = 0; i < 50; i++) {
    const line = (await auditLines()).find((l) => l.includes(marker))
    if (line) return line
    await new Promise((r) => setTimeout(r, 20))
  }
  return undefined
}

describe('git audit bridge', () => {
  let dir: string
  let repo: string

  beforeAll(async () => {
    replaceState(structuredClone(INITIAL_APP_STATE))
    registerGitAudit()
    dir = await mkdtemp(join(tmpdir(), 'gris-audit-'))
    repo = join(dir, 'repo')
    await makeRepo(repo)
  })
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('audits mutating subcommands with source git', async () => {
    const marker = `audit-bridge-${Date.now()}`
    await writeFile(join(repo, 'x.ts'), 'export {}\n')
    await git(repo, 'add', '-A')
    await runGit(repo, ['commit', '-m', marker])

    const line = await waitForLine(marker)
    expect(line).toBeDefined()
    const entry = JSON.parse(line!)
    expect(entry.source).toBe('git')
    expect(entry.command).toContain('git commit')
    expect(entry.exitCode).toBe(0)
  })

  it('does not audit read operations', async () => {
    const before = (await auditLines()).length
    await runGit(repo, ['status', '--porcelain=v2', '--branch'])
    await runGit(repo, ['log', '-1', '--format=%H'])
    // give any (wrong) async append a chance to land
    await new Promise((r) => setTimeout(r, 100))
    expect((await auditLines()).length).toBe(before)
  })
})
