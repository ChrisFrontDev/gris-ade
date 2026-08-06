import type { RepoGitStatus } from '@shared/types'

/**
 * Presentation policy for a repo's live git status. A recorded error wins
 * over everything: after a failed refresh the entry is absent, and showing
 * 'loading…' would lie about a refresh that already ran and failed.
 */
export type RepoStatusView =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; status: RepoGitStatus }

export function repoStatusView(
  status: RepoGitStatus | undefined,
  error: string | undefined
): RepoStatusView {
  if (error !== undefined) return { kind: 'error', message: error }
  if (!status) return { kind: 'loading' }
  return { kind: 'ready', status }
}
