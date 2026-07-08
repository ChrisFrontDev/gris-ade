import { execFile } from 'node:child_process'

/**
 * The single entry point for every git invocation in gris-ade.
 * Always execFile with an args array (never a shell), always scoped to a
 * directory via -C. Later phases hook the audit log in here.
 *
 * withRepoLock serializes mutating operations that contend on a repo's
 * shared .git directory (worktree add/remove take locks there), while
 * letting different repos run in parallel.
 */

export interface GitResult {
  stdout: string
  stderr: string
  code: number
}

export class GitError extends Error {
  constructor(
    readonly dir: string,
    readonly args: string[],
    readonly result: GitResult
  ) {
    super(`git ${args.join(' ')} failed (${result.code}) in ${dir}: ${result.stderr.trim()}`)
  }
}

type GitCallListener = (dir: string, args: string[], result: GitResult) => void
const callListeners: GitCallListener[] = []

export function onGitCall(listener: GitCallListener): void {
  callListeners.push(listener)
}

export async function runGit(
  dir: string,
  args: string[],
  opts: { allowFail?: boolean; stdin?: string } = {}
): Promise<GitResult> {
  const result = await new Promise<GitResult>((resolve) => {
    const child = execFile(
      'git',
      ['-C', dir, ...args],
      { maxBuffer: 64 * 1024 * 1024, env: process.env },
      (error, stdout, stderr) => {
        const code =
          error && typeof (error as NodeJS.ErrnoException & { code?: unknown }).code === 'number'
            ? ((error as unknown as { code: number }).code ?? 1)
            : error
              ? 1
              : 0
        resolve({ stdout, stderr, code })
      }
    )
    if (opts.stdin !== undefined && child.stdin) {
      child.stdin.write(opts.stdin)
      child.stdin.end()
    }
  })
  for (const listener of callListeners) listener(dir, args, result)
  if (result.code !== 0 && !opts.allowFail) throw new GitError(dir, args, result)
  return result
}

/** true when dir is inside a git work tree or is a repo root */
export async function isGitRepo(dir: string): Promise<boolean> {
  const res = await runGit(dir, ['rev-parse', '--is-inside-work-tree'], { allowFail: true })
  return res.code === 0 && res.stdout.trim() === 'true'
}

export async function getRemoteUrl(dir: string): Promise<string | undefined> {
  const res = await runGit(dir, ['remote', 'get-url', 'origin'], { allowFail: true })
  return res.code === 0 ? res.stdout.trim() : undefined
}

// --- per-repo lock ---------------------------------------------------------

const locks = new Map<string, Promise<unknown>>()

export async function getCommonDir(repoDir: string): Promise<string> {
  const res = await runGit(repoDir, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  return res.stdout.trim()
}

/** Serialize fn against all other locked operations on the same repository. */
export async function withRepoLock<T>(repoDir: string, fn: () => Promise<T>): Promise<T> {
  const key = await getCommonDir(repoDir)
  const previous = locks.get(key) ?? Promise.resolve()
  const run = previous.then(fn, fn)
  locks.set(
    key,
    run.catch(() => undefined)
  )
  try {
    return await run
  } finally {
    if (locks.get(key) === run.catch(() => undefined)) locks.delete(key)
  }
}
