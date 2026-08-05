import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, Check, ExternalLink, RefreshCw, ShieldCheck } from 'lucide-react'
import type {
  TaskDeliveryCheck,
  TaskFinishPlan,
  TaskFinishRepoPlan,
  WorkspaceRoot
} from '@shared/types'
import { cn } from '@/lib/utils'
import { openBrowserTab, openGitPanel, openReviewTab } from '../uiStore'
import { Chip } from '../components/Chip'
import { CleanupDialog } from '../components/CleanupDialog'

const STATUS_COPY: Record<TaskFinishPlan['status'], string> = {
  blocked: 'Needs attention',
  'needs-verification': 'Needs verification',
  'ready-to-deliver': 'Ready to deliver',
  'ready-to-confirm': 'Ready to confirm',
  delivered: 'Delivered'
}

function checkLabel(check: TaskDeliveryCheck): string {
  if (check.status === 'skipped') return `${check.kind}: not configured`
  return `${check.kind}: ${check.status}`
}

function RepoDeliveryCard({
  workspace,
  taskId,
  repo
}: {
  workspace: WorkspaceRoot
  taskId: string
  repo: TaskFinishRepoPlan
}): React.JSX.Element {
  return (
    <section className="rounded-lg border border-border bg-panel/30 p-3">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-medium">{repo.repoName}</h3>
            <span className="font-mono text-[11px] text-muted-foreground">
              {repo.branch} → {repo.baseRef}
            </span>
            {repo.noChanges ? (
              <Chip>no changes</Chip>
            ) : repo.deliveredToBase ? (
              <Chip variant="ok">in base</Chip>
            ) : (
              <Chip>{repo.committedAhead} committed</Chip>
            )}
            {repo.dirty && <Chip variant="danger">dirty</Chip>}
            {repo.mergeConflict && <Chip variant="danger">merge conflict</Chip>}
          </div>
          {repo.headSha && (
            <p className="mt-1 font-mono text-[10px] text-muted-foreground">
              task {repo.headSha.slice(0, 8)}
              {repo.baseSha && ` · base ${repo.baseSha.slice(0, 8)}`}
              {repo.baseAhead > 0 && ` · base +${repo.baseAhead}`}
            </p>
          )}
        </div>
        <div className="flex shrink-0 gap-1">
          <button
            className="rounded border border-border px-2 py-1 text-[11px] hover:bg-accent"
            onClick={() =>
              openGitPanel(workspace.id, { repoId: repo.repoId, worktreeId: repo.worktreeId })
            }
          >
            Source Control
          </button>
          {repo.compareUrl && !repo.deliveredToBase && !repo.noChanges && (
            <button
              className="inline-flex items-center gap-1 rounded border border-border px-2 py-1 text-[11px] hover:bg-accent"
              title="Open GitHub compare; creating a PR remains an explicit GitHub action"
              onClick={() => openBrowserTab(workspace.id, repo.compareUrl!, taskId)}
            >
              PR handoff <ExternalLink size={10} />
            </button>
          )}
        </div>
      </div>

      {repo.checks.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1">
          {repo.checks.map((check) => (
            <Chip
              key={`${check.repoId}:${check.kind}`}
              variant={
                check.status === 'passed'
                  ? 'ok'
                  : check.status === 'failed'
                    ? 'danger'
                    : 'neutral'
              }
              title={
                check.command
                  ? `${check.command} · ${(check.durationMs / 1000).toFixed(1)}s`
                  : 'No configured command'
              }
            >
              {checkLabel(check)}
            </Chip>
          ))}
        </div>
      )}

      {repo.blockers.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-[11px] text-destructive">
          {repo.blockers.map((blocker) => (
            <li key={blocker}>• {blocker}</li>
          ))}
        </ul>
      )}
      {repo.warnings.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-[11px] text-amber-300">
          {repo.warnings.map((warning) => (
            <li key={warning}>• {warning}</li>
          ))}
        </ul>
      )}
    </section>
  )
}

export function FinishTaskView({
  workspace,
  taskId,
  onClose
}: {
  workspace: WorkspaceRoot
  taskId: string
  onClose: () => void
}): React.JSX.Element {
  const task = workspace.tasks.find((candidate) => candidate.id === taskId)
  const [plan, setPlan] = useState<TaskFinishPlan | null>(null)
  const [loading, setLoading] = useState(true)
  const [action, setAction] = useState<'verify' | 'confirm' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [showCleanup, setShowCleanup] = useState(false)

  const refresh = useCallback(async (): Promise<void> => {
    try {
      const next = await window.gris.invoke('task:finishPlan', {
        workspaceId: workspace.id,
        taskId
      })
      setPlan(next)
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }, [workspace.id, taskId])

  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => void refresh(), 5000)
    return () => window.clearInterval(timer)
  }, [refresh])

  async function invokeAction(kind: 'verify' | 'confirm'): Promise<void> {
    setAction(kind)
    setError(null)
    try {
      const next = await window.gris.invoke(
        kind === 'verify' ? 'task:verifyDelivery' : 'task:confirmDelivery',
        { workspaceId: workspace.id, taskId }
      )
      setPlan(next)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setAction(null)
    }
  }

  if (!task) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
        Task is no longer available.
      </div>
    )
  }

  return (
    <div className="h-full overflow-y-auto bg-background p-5">
      <div className="mx-auto max-w-4xl space-y-4">
        <header className="flex items-start gap-3">
          <button
            className="mt-0.5 rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            title="Close Finish Task Center"
            onClick={onClose}
          >
            <ArrowLeft size={15} />
          </button>
          <div className="min-w-0 flex-1">
            <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              Finish Task Center
            </p>
            <h2 className="truncate text-lg font-semibold">{task.title}</h2>
            <p className="text-xs text-muted-foreground">
              Verify committed heads, deliver them through your normal Git workflow, then confirm
              containment before cleanup.
            </p>
          </div>
          <button
            className="rounded border border-border p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
            title="Refresh live readiness"
            onClick={() => void refresh()}
          >
            <RefreshCw size={13} className={cn(loading && 'animate-spin')} />
          </button>
        </header>

        {error && (
          <p className="rounded-md border border-destructive/30 bg-destructive/10 p-2 text-xs text-destructive">
            {error}
          </p>
        )}

        {plan && plan.runningAgentCount > 0 && (
          <p className="rounded-md border border-amber-500/30 bg-amber-500/10 p-2 text-xs text-amber-300">
            {plan.runningAgentCount} managed agent{plan.runningAgentCount === 1 ? ' is' : 's are'}
            {' still running for this task. Finish or stop them before verification, confirmation, or cleanup.'}
          </p>
        )}

        {!plan ? (
          <p className="text-sm text-muted-foreground">Checking every task repository…</p>
        ) : (
          <>
            <section className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card p-3">
              <Chip
                variant={
                  plan.status === 'delivered' || plan.status === 'ready-to-confirm'
                    ? 'ok'
                    : plan.status === 'blocked'
                      ? 'danger'
                      : 'neutral'
                }
              >
                {STATUS_COPY[plan.status]}
              </Chip>
              {plan.verifiedAt && (
                <span className="text-[11px] text-muted-foreground">
                  verified {new Date(plan.verifiedAt).toLocaleString()}
                </span>
              )}
              {plan.confirmedAt && (
                <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400">
                  <ShieldCheck size={12} /> confirmed {new Date(plan.confirmedAt).toLocaleString()}
                </span>
              )}
              <span className="ml-auto flex gap-2">
                <button
                  className="rounded border border-border px-2.5 py-1 text-xs hover:bg-accent"
                  onClick={() => openReviewTab(workspace.id, task.id, `review · ${task.slug}`)}
                >
                  Review changes
                </button>
                <button
                  className="rounded bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-40"
                  disabled={!plan.canVerify || action !== null}
                  onClick={() => void invokeAction('verify')}
                >
                  {action === 'verify' ? 'Running checks…' : 'Run test + build'}
                </button>
              </span>
            </section>

            <div className="space-y-2">
              {plan.repos.map((repo) => (
                <RepoDeliveryCard
                  key={repo.worktreeId}
                  workspace={workspace}
                  taskId={task.id}
                  repo={repo}
                />
              ))}
            </div>

            <section className="rounded-lg border border-border bg-card p-4">
              {plan.status === 'blocked' && (
                <p className="text-xs text-muted-foreground">
                  Resolve the repository blockers above. Gris will not commit, stash, reset,
                  merge, push, or delete anything to make the task eligible.
                </p>
              )}
              {plan.status === 'needs-verification' && (
                <p className="text-xs text-muted-foreground">
                  Run the configured checks. Results are bound to the exact current task commits;
                  a later commit makes them stale.
                </p>
              )}
              {plan.status === 'ready-to-deliver' && (
                <p className="text-xs text-muted-foreground">
                  Checks passed. Publish or merge each branch using Source Control or the PR
                  handoff, update the local base refs, then refresh this page.
                </p>
              )}
              {plan.status === 'ready-to-confirm' && (
                <div className="flex items-center justify-between gap-4">
                  <p className="text-xs text-muted-foreground">
                    Every configured base contains its verified task head. Confirming records those
                    exact refs; it does not delete worktrees or branches.
                  </p>
                  <button
                    className="inline-flex shrink-0 items-center gap-1 rounded bg-emerald-500 px-3 py-1.5 text-xs font-medium text-black hover:bg-emerald-400 disabled:opacity-40"
                    disabled={!plan.canConfirmDelivery || action !== null}
                    onClick={() => void invokeAction('confirm')}
                  >
                    <Check size={12} />
                    {action === 'confirm' ? 'Confirming…' : 'Confirm delivered'}
                  </button>
                </div>
              )}
              {plan.status === 'delivered' && (
                <div className="flex items-center justify-between gap-4">
                  <p className="text-xs text-muted-foreground">
                    Delivery is confirmed. Cleanup remains an explicit per-worktree decision and
                    task branches are preserved unless you choose otherwise.
                  </p>
                  <button
                    className="shrink-0 rounded border border-border px-3 py-1.5 text-xs hover:bg-accent"
                    disabled={!plan.cleanupEligible}
                    onClick={() => setShowCleanup(true)}
                  >
                    Clean up delivered task…
                  </button>
                </div>
              )}
            </section>
          </>
        )}
      </div>
      {showCleanup && (
        <CleanupDialog workspace={workspace} task={task} onClose={() => setShowCleanup(false)} />
      )}
    </div>
  )
}
