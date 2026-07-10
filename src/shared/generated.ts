/**
 * Worktree-relative paths of agent tooling files. gris-ade no longer
 * generates any itself (settings.json generation was removed), but
 * worktrees created before that — and .claude/ files agents create at
 * runtime — still match; dirty-state accounting and the review surface
 * treat them as tooling, not task work. Shared so main and renderer
 * agree on the filter.
 *
 * CLAUDE.md / AGENTS.md are deliberately NOT here: gris-ade never writes
 * them — they are the user's own files and always count as real changes.
 */
export function isGeneratedPath(relPath: string): boolean {
  return relPath === '.claude' || relPath.startsWith('.claude/')
}
