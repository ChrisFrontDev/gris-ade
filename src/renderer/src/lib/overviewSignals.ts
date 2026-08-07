import type { AppState, TestOutcome, WorkspaceRoot } from '@shared/types'

/**
 * Pure policy for the overview's lower-half sections ("what needs me" and
 * "what happened lately"). Rendering lives in OverviewSections.tsx; every
 * decision about WHAT deserves a row is made here so it can be tested
 * without a component harness.
 */

export type AttentionItem =
  | { kind: 'status-error'; repoId: string; repoName: string; message: string }
  | { kind: 'approval'; count: number }
  | { kind: 'dirty'; repoId: string; repoName: string; changed: number }
  | { kind: 'unpushed'; repoId: string; repoName: string; ahead: number }

/**
 * What in this workspace needs the user right now, most urgent first:
 * broken status → agents blocked on approval → dirty checkouts → unpushed
 * commits. An empty list hides the whole section (no "all clear" filler).
 */
export function overviewAttentionItems(
  workspace: WorkspaceRoot,
  state: Pick<AppState, 'gitStatus' | 'gitStatusErrors' | 'pendingRemoteOps'>
): AttentionItem[] {
  const items: AttentionItem[] = []
  for (const repo of workspace.repos) {
    const message = state.gitStatusErrors[repo.id]
    if (message) items.push({ kind: 'status-error', repoId: repo.id, repoName: repo.name, message })
  }
  const pending = state.pendingRemoteOps.filter((op) => op.workspaceId === workspace.id).length
  if (pending > 0) items.push({ kind: 'approval', count: pending })
  for (const repo of workspace.repos) {
    const status = state.gitStatus[repo.id]
    if (!status) continue
    const changed = status.staged.length + status.unstaged.length + status.untracked.length
    if (status.dirty && changed > 0) {
      items.push({ kind: 'dirty', repoId: repo.id, repoName: repo.name, changed })
    }
    if (status.ahead > 0) {
      items.push({ kind: 'unpushed', repoId: repo.id, repoName: repo.name, ahead: status.ahead })
    }
  }
  return items
}

/** First-run bridge: the Detected section is visible only while a workspace
 *  has zero registered repos — it self-dismisses on first registration. */
export function showDetectedSection(
  workspace: Pick<WorkspaceRoot, 'repos' | 'detectedUnregistered'>
): boolean {
  return workspace.repos.length === 0
}

/** Repos with a recorded test outcome; 'not-run' is the absence of signal,
 *  not a row. Empty list renders the section's honest empty line. */
export function overviewTestOutcomes(
  workspace: WorkspaceRoot,
  testStatus: Record<string, TestOutcome>
): Array<{ repoId: string; repoName: string; outcome: Exclude<TestOutcome, 'not-run'> }> {
  return workspace.repos
    .filter((repo) => {
      const outcome = testStatus[repo.id]
      return outcome === 'passed' || outcome === 'failed'
    })
    .map((repo) => ({
      repoId: repo.id,
      repoName: repo.name,
      outcome: testStatus[repo.id] as Exclude<TestOutcome, 'not-run'>
    }))
}
