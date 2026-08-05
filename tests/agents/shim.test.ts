import { execFile } from 'node:child_process'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFile, ensureShims, shimDir, shimEnv } from '../../src/main/terminal/shim'
import { makeMonuLikeWorkspace, type MonuLikeFixture } from '../fixtures/makeFixture'

const execFileAsync = promisify(execFile)
const TASK_ID = `shim-test-${process.pid}`
const TASK_CONTEXT = {
  workspaceId: 'shim-workspace',
  scope: { kind: 'task', taskId: TASK_ID }
} as const

/** Runs the generated shim exactly as an agent PTY would: shim dir first on PATH. */
async function runShimGit(
  args: string[],
  cwd: string,
  extraEnv: Record<string, string> = {}
): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(join(shimDir(TASK_CONTEXT), 'git'), args, {
      cwd,
      env: { ...process.env, ...shimEnv(TASK_CONTEXT), ...extraEnv }
    })
    return { code: 0, stdout, stderr }
  } catch (error) {
    const e = error as { code?: number; stdout?: string; stderr?: string }
    return { code: e.code ?? 1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' }
  }
}

describe('git shim', () => {
  let fixture: MonuLikeFixture

  beforeAll(async () => {
    fixture = await makeMonuLikeWorkspace(['svc-api'])
    await ensureShims(TASK_CONTEXT)
  })

  afterAll(async () => {
    await fixture.cleanup()
    await rm(shimDir(TASK_CONTEXT), { recursive: true, force: true })
    await rm(auditFile(TASK_CONTEXT), { force: true })
  })

  it('passes non-remote commands through to real git and audits them', async () => {
    const repo = join(fixture.root, 'svc-api')
    const result = await runShimGit(['status', '--porcelain'], repo)
    expect(result.code).toBe(0)

    const audit = await readFile(auditFile(TASK_CONTEXT), 'utf8')
    const entries = audit.trim().split('\n').map((l) => JSON.parse(l))
    const statusEntry = entries.find((e) => e.command.startsWith('git status'))
    expect(statusEntry).toMatchObject({ source: 'shim', taskId: TASK_ID, blocked: false })
  })

  it('blocks push/pull/merge/rebase with exit 1 and an explanation, and audits the attempt', async () => {
    const repo = join(fixture.root, 'svc-api')
    for (const cmd of ['push', 'pull', 'merge', 'rebase']) {
      const result = await runShimGit([cmd], repo)
      expect(result.code, cmd).toBe(1)
      expect(result.stderr).toContain('blocked in agent sessions')
    }
    const audit = await readFile(auditFile(TASK_CONTEXT), 'utf8')
    const blocked = audit
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l))
      .filter((e) => e.blocked === true)
    expect(blocked.map((e) => e.command)).toEqual(
      expect.arrayContaining(['git push', 'git pull', 'git merge', 'git rebase'])
    )
  })

  it('allows gated commands through when the user-approval env var is set', async () => {
    const repo = join(fixture.root, 'svc-api')
    // 'merge' is gated; with approval it must reach REAL git. --abort with
    // no merge in progress fails fast and offline with git's own error.
    const result = await runShimGit(['merge', '--abort'], repo, { GRIS_ADE_ALLOW_REMOTE: '1' })
    expect(result.stderr).not.toContain('blocked in agent sessions')
    expect(result.stderr.toLowerCase()).toContain('merge')

    const audit = await readFile(auditFile(TASK_CONTEXT), 'utf8')
    const entry = audit
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l))
      .find((e) => e.command === 'git merge --abort')
    expect(entry?.blocked).toBe(false)
  })
})
