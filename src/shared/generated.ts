/**
 * Worktree-relative paths of files gris-ade generates for agents.
 * Dirty-state accounting and the review surface treat these as tooling,
 * not task work. Shared so main and renderer agree on the filter.
 */
export function isGeneratedPath(relPath: string): boolean {
  return (
    relPath === 'CLAUDE.md' ||
    relPath === 'AGENTS.md' ||
    relPath === '.claude' ||
    relPath.startsWith('.claude/')
  )
}
