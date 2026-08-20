import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * Tolerant reader for `.worktree-manager.json` — a config file owned by an
 * external worktree-manager tool. We read the subset we need and never
 * write the file back, so the external tool's richer fields
 * (test_branch, merge_strategy, uat_branch, …) are never at risk.
 */

export interface WorkspaceConfig {
  name?: string
  /** Raw .worktree-manager.json value. Relative paths resolve from the workspace root. */
  worktreesDir?: string
  projects: Array<{ name: string; baseBranch: string }>
}

export const DEFAULT_BASE_BRANCH = 'main'

export async function readWorkspaceConfig(rootPath: string): Promise<WorkspaceConfig | null> {
  let raw: string
  try {
    raw = await readFile(join(rootPath, '.worktree-manager.json'), 'utf8')
  } catch {
    return null
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const obj = parsed as Record<string, unknown>

  const projects: WorkspaceConfig['projects'] = []
  if (Array.isArray(obj.projects)) {
    for (const entry of obj.projects) {
      if (typeof entry !== 'object' || entry === null) continue
      const project = entry as Record<string, unknown>
      if (typeof project.name !== 'string' || project.name === '') continue
      projects.push({
        name: project.name,
        baseBranch:
          typeof project.base_branch === 'string' && project.base_branch !== ''
            ? project.base_branch
            : DEFAULT_BASE_BRANCH
      })
    }
  }

  return {
    name: typeof obj.name === 'string' ? obj.name : undefined,
    worktreesDir:
      typeof obj.worktrees_dir === 'string' && obj.worktrees_dir !== ''
        ? obj.worktrees_dir
        : undefined,
    projects
  }
}
