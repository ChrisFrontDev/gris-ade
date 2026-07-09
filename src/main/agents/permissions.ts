import type { WorkspaceRoot, WorktreeRecord } from '@shared/types'

/**
 * Per-worktree .claude/settings.json. Claude Code enforces these deny rules
 * in-process; codex has no equivalent (documented gap — codex relies on cwd
 * scoping, the user's own AGENTS.md if present, and the PATH shim).
 */
export function renderClaudeSettings(
  workspace: WorkspaceRoot,
  _worktree: WorktreeRecord
): string {
  const deny = [
    'Bash(git push*)',
    'Bash(git pull*)',
    'Bash(git merge*)',
    'Bash(git rebase*)',
    'Bash(gh pr create*)',
    // protected boundaries: detected but unregistered repos
    ...workspace.detectedUnregistered.flatMap((d) => [
      `Read(${d.path}/**)`,
      `Edit(${d.path}/**)`,
      `Write(${d.path}/**)`
    ]),
    // other repos' primary checkouts are off-limits from this worktree
    ...workspace.repos
      .filter((r) => r.relPath !== '.')
      .flatMap((r) => [`Edit(${r.path}/**)`, `Write(${r.path}/**)`])
  ]

  return JSON.stringify(
    {
      permissions: {
        deny,
        additionalDirectories: []
      }
    },
    null,
    2
  )
}
