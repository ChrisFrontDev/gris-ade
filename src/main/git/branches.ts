import { runGit } from './exec'

export async function branchExists(repoDir: string, branch: string): Promise<boolean> {
  const res = await runGit(repoDir, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], {
    allowFail: true
  })
  return res.code === 0
}

export async function renameBranch(repoDir: string, from: string, to: string): Promise<void> {
  await runGit(repoDir, ['branch', '-m', from, to])
}

export async function deleteBranch(repoDir: string, branch: string): Promise<void> {
  await runGit(repoDir, ['branch', '-D', branch])
}

export async function isDetachedHead(repoDir: string): Promise<boolean> {
  const res = await runGit(repoDir, ['symbolic-ref', '-q', 'HEAD'], { allowFail: true })
  return res.code !== 0
}

/** Resolve a ref to a commit sha; throws when the ref does not exist. */
export async function resolveRef(repoDir: string, ref: string): Promise<string> {
  const res = await runGit(repoDir, ['rev-parse', '--verify', `${ref}^{commit}`])
  return res.stdout.trim()
}
