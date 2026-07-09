/**
 * Worktree-relative paths of files gris-ade generates for agents.
 * Dirty-state accounting and the review surface treat these as tooling,
 * not task work. Shared so main and renderer agree on the filter.
 *
 * CLAUDE.md / AGENTS.md are deliberately NOT here: gris-ade never writes
 * them — they are the user's own files and always count as real changes.
 */
export function isGeneratedPath(relPath: string): boolean {
  return relPath === '.claude' || relPath.startsWith('.claude/')
}
