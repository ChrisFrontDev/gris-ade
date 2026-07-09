import type { SyncResult } from '@shared/types'
import { runGit, withRepoLock } from './exec'

/**
 * User-initiated remote operations. These return a classified SyncResult
 * instead of throwing, so the UI renders actionable guidance rather than
 * raw git stderr. Everything runs under the per-repo lock — fetch/pull
 * rewrite refs shared by every worktree of the repo.
 *
 * Pull defaults to --ff-only: the panel never creates a merge (or its
 * conflicts) silently; diverged branches are surfaced as NEEDS_MERGE and
 * resolved in a terminal.
 */

/** First configured remote, or null when the repo has none (sync UI hides). */
export async function remoteInfo(dir: string): Promise<{ remote: string | null }> {
  const res = await runGit(dir, ['remote'], { allowFail: true })
  const first = res.stdout.split('\n').find((l) => l.trim() !== '')
  return { remote: first?.trim() ?? null }
}

/**
 * Maps git's stderr to an actionable error code — a UX policy decision:
 * which failures deserve their own guidance vs. falling through to OTHER.
 * Order matters: the first match wins.
 */
export function classifySyncError(stderr: string): Extract<SyncResult, { ok: false }> {
  const rules: Array<{ pattern: RegExp; code: Extract<SyncResult, { ok: false }>['code'] }> = [
    { pattern: /no tracking information|has no upstream branch/i, code: 'NO_UPSTREAM' },
    { pattern: /not possible to fast-forward|divergent branches/i, code: 'NEEDS_MERGE' },
    { pattern: /\[rejected\]|non-fast-forward|fetch first|failed to push some refs/i, code: 'REJECTED_NON_FF' },
    { pattern: /conflict/i, code: 'CONFLICTS' },
    { pattern: /authentication failed|permission denied|could not read from remote|403|401/i, code: 'AUTH' }
  ]
  const match = rules.find((r) => r.pattern.test(stderr))
  return { ok: false, code: match?.code ?? 'OTHER', message: stderr.trim() }
}

function toResult(res: { stdout: string; stderr: string; code: number }): SyncResult {
  return res.code === 0
    ? { ok: true, output: `${res.stdout}${res.stderr}`.trim() }
    : classifySyncError(res.stderr)
}

export async function fetchRemote(dir: string): Promise<SyncResult> {
  return withRepoLock(dir, async () =>
    toResult(await runGit(dir, ['fetch', '--prune'], { allowFail: true }))
  )
}

export async function pullRemote(
  dir: string,
  opts: { ffOnly?: boolean; fromBranch?: string } = {}
): Promise<SyncResult> {
  return withRepoLock(dir, async () => {
    const args = ['pull']
    if (opts.ffOnly !== false) args.push('--ff-only')
    if (opts.fromBranch) {
      // explicit source instead of the tracked upstream; still --ff-only,
      // so a diverged source surfaces as NEEDS_MERGE like any other pull
      const { remote } = await remoteInfo(dir)
      if (!remote) return { ok: false, code: 'OTHER', message: 'No remote configured' }
      const branch = opts.fromBranch.startsWith(`${remote}/`)
        ? opts.fromBranch.slice(remote.length + 1)
        : opts.fromBranch
      if (branch === '' || branch.startsWith('-')) {
        return { ok: false, code: 'OTHER', message: `Invalid branch: '${opts.fromBranch}'` }
      }
      args.push(remote, branch)
    }
    return toResult(await runGit(dir, args, { allowFail: true }))
  })
}

export async function pushRemote(
  dir: string,
  opts: { setUpstream?: boolean; branch?: string } = {}
): Promise<SyncResult> {
  return withRepoLock(dir, async () => {
    const args =
      opts.setUpstream && opts.branch ? ['push', '-u', 'origin', opts.branch] : ['push']
    return toResult(await runGit(dir, args, { allowFail: true }))
  })
}
