import { readFile, stat, readdir } from 'node:fs/promises'
import { basename, join, relative } from 'node:path'
import type { DetectedRepo, DuplicateGroup } from '@shared/types'
import { getRemoteUrl, isGitRepo, runGit } from '../git/exec'

/**
 * Nested-repo discovery. This is a filesystem walk on purpose: the whole
 * point is finding repos the parent repo's .gitignore hides, which git
 * itself cannot list. Discovery only *suggests* — registration is always
 * an explicit user action.
 */

const SKIP_DIRS = new Set(['node_modules', 'dist', 'out', 'build', 'tmp', '.venv', 'venv'])
const MAX_DEPTH = 4

export interface DiscoveryResult {
  rootIsRepo: boolean
  rootRemoteUrl?: string
  detected: DetectedRepo[]
  duplicateGroups: DuplicateGroup[]
}

type GitMarker = 'repo' | 'submodule' | 'linked-worktree' | 'none'

async function classifyGitMarker(dir: string): Promise<GitMarker> {
  const gitPath = join(dir, '.git')
  let info
  try {
    info = await stat(gitPath)
  } catch {
    return 'none'
  }
  if (info.isDirectory()) return 'repo'
  // A .git *file* points elsewhere: submodules point into the superproject's
  // .git/modules, linked worktrees into the main repo's .git/worktrees.
  try {
    const contents = await readFile(gitPath, 'utf8')
    if (/\.git[\\/]modules[\\/]/.test(contents)) return 'submodule'
    if (/[\\/]worktrees[\\/]/.test(contents)) return 'linked-worktree'
  } catch {
    /* unreadable marker — treat as opaque repo boundary */
  }
  return 'repo'
}

export async function discoverRepos(
  rootPath: string,
  worktreesDir: string
): Promise<DiscoveryResult> {
  const rootIsRepo = await isGitRepo(rootPath)
  const rootRemoteUrl = rootIsRepo ? await getRemoteUrl(rootPath) : undefined

  const detected: DetectedRepo[] = []
  const worktreesAbs = join(rootPath, worktreesDir)

  async function walk(dir: string, depth: number): Promise<void> {
    if (depth > MAX_DEPTH) return
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue
      const child = join(dir, entry.name)
      if (child === worktreesAbs) continue

      const marker = await classifyGitMarker(child)
      if (marker === 'repo') {
        detected.push({
          path: child,
          name: entry.name,
          remoteUrl: await getRemoteUrl(child),
          ignoredByParent: rootIsRepo ? await isIgnoredByRoot(rootPath, child) : false
        })
        continue // a repo is a boundary — never descend into it
      }
      if (marker === 'submodule' || marker === 'linked-worktree') continue
      await walk(child, depth + 1)
    }
  }

  await walk(rootPath, 1)
  return { rootIsRepo, rootRemoteUrl, detected, duplicateGroups: groupDuplicates(detected) }
}

async function isIgnoredByRoot(rootPath: string, childPath: string): Promise<boolean> {
  const rel = relative(rootPath, childPath)
  const res = await runGit(rootPath, ['check-ignore', '-q', rel], { allowFail: true })
  return res.code === 0
}

/**
 * Normalize a git remote URL so ssh/https checkouts of the same repository
 * compare equal: git@github.com:o/r.git ≡ https://github.com/o/r
 */
export function normalizeRemoteUrl(url: string): string {
  let s = url.trim().toLowerCase()
  s = s.replace(/^ssh:\/\//, '')
  s = s.replace(/^(https?|git):\/\//, '')
  s = s.replace(/^[^@]+@/, '')
  s = s.replace(':', '/')
  s = s.replace(/\.git$/, '')
  s = s.replace(/\/+$/, '')
  return s
}

export function groupDuplicates(detected: DetectedRepo[]): DuplicateGroup[] {
  const byKey = new Map<string, DetectedRepo[]>()
  for (const repo of detected) {
    const key = repo.remoteUrl ? normalizeRemoteUrl(repo.remoteUrl) : `name:${basename(repo.path)}`
    const group = byKey.get(key)
    if (group) group.push(repo)
    else byKey.set(key, [repo])
  }
  const groups: DuplicateGroup[] = []
  for (const [key, candidates] of byKey) {
    if (candidates.length > 1) groups.push({ key, candidates })
  }
  return groups
}
