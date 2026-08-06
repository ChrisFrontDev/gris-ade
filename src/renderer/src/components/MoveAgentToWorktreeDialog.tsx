import { useCallback, useEffect, useState } from 'react'
import { ArrowRight, GitBranch, Loader2 } from 'lucide-react'
import type { AgentMoveWorktreePlan } from '@shared/types'

export function MoveAgentToWorktreeDialog({
  sessionId,
  sessionTitle,
  onMoved,
  onClose
}: {
  sessionId: string
  sessionTitle: string
  onMoved: (workspaceId: string, taskId: string) => void
  onClose: () => void
}): React.JSX.Element {
  const [plan, setPlan] = useState<AgentMoveWorktreePlan | null>(null)
  const [title, setTitle] = useState('')
  const [slug, setSlug] = useState('')
  const [initialized, setInitialized] = useState(false)
  const [loading, setLoading] = useState(true)
  const [moving, setMoving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !moving) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, moving])

  const loadPlan = useCallback(
    async (requestedSlug?: string): Promise<void> => {
      setLoading(true)
      try {
        const next = await window.gris.invoke('agent:moveToWorktreePlan', {
          sessionId,
          slug: requestedSlug
        })
        setPlan(next)
        setError(null)
        if (!initialized) {
          setTitle(next.suggestedTitle || sessionTitle)
          setSlug(next.suggestedSlug)
          setInitialized(true)
        }
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        setLoading(false)
      }
    },
    [initialized, sessionId, sessionTitle]
  )

  useEffect(() => {
    void loadPlan()
  }, [loadPlan])

  useEffect(() => {
    if (!initialized || !slug) return
    const timer = window.setTimeout(() => void loadPlan(slug), 250)
    return () => window.clearTimeout(timer)
  }, [initialized, loadPlan, slug])

  async function move(): Promise<void> {
    if (!plan?.eligible || !title.trim() || !slug.trim()) return
    setMoving(true)
    setError(null)
    try {
      const result = await window.gris.invoke('agent:moveToWorktree', {
        sessionId,
        title: title.trim(),
        slug: slug.trim()
      })
      onMoved(result.workspaceId, result.taskId)
      onClose()
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause)
      await loadPlan(slug)
      setError(message)
    } finally {
      setMoving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/65 p-6">
      <div className="max-h-full w-[620px] overflow-y-auto rounded-xl border border-border bg-card p-5 shadow-2xl">
        <div className="mb-4 flex items-start gap-3">
          <span className="rounded-lg bg-primary/15 p-2 text-primary">
            <GitBranch size={18} />
          </span>
          <div>
            <h2 className="text-base font-semibold">Move to worktree</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Move the clean working branch from Primary into a resumable task.
            </p>
          </div>
        </div>

        {loading && !plan ? (
          <div className="flex items-center rounded-lg border border-border p-4 text-xs text-muted-foreground">
            <Loader2 size={14} className="mr-2 animate-spin" /> Checking live Git state…
          </div>
        ) : (
          <>
            {(error || plan?.reason) && (
              <p className="mb-4 rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                {error ?? plan?.reason}
              </p>
            )}

            <div className="grid grid-cols-2 gap-3">
              <label className="text-xs text-muted-foreground">
                Task title
                <input
                  className="mt-1 w-full rounded-md border border-input bg-transparent px-2 py-1.5 text-sm text-foreground outline-none focus:border-ring"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  autoFocus
                />
              </label>
              <label className="text-xs text-muted-foreground">
                Task slug
                <input
                  className="mt-1 w-full rounded-md border border-input bg-transparent px-2 py-1.5 font-mono text-sm text-foreground outline-none focus:border-ring"
                  value={slug}
                  onChange={(event) => setSlug(event.target.value)}
                  spellCheck={false}
                />
              </label>
            </div>

            {plan?.repos.length ? (
              <ul className="mt-4 space-y-1.5">
                {plan.repos.map((repo) => (
                  <li
                    key={repo.repoId}
                    className="rounded-lg border border-border bg-black/10 px-3 py-2 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{repo.repoName}</span>
                      <span className="ml-auto inline-flex items-center gap-1 font-mono text-[10px] text-muted-foreground">
                        Primary: {repo.branch} <ArrowRight size={10} /> {repo.baseBranch}
                      </span>
                    </div>
                    <p className="mt-1 truncate font-mono text-[10px] text-muted-foreground/70">
                      worktree: {repo.worktreePath}
                    </p>
                  </li>
                ))}
              </ul>
            ) : null}

            <div className="mt-4 rounded-lg border border-border bg-muted/20 px-3 py-2.5 text-[11px] leading-relaxed text-muted-foreground">
              Gris will switch each listed Primary checkout to its configured base branch, create a
              task worktree on the current working branch, and route future resume/review actions to
              that task. It will not commit, stash, reset, push, or delete anything.
            </div>
          </>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <button
            className="rounded-md border border-border px-3 py-1.5 text-xs hover:bg-accent"
            disabled={moving}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            className="inline-flex items-center rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:pointer-events-none disabled:opacity-40"
            disabled={loading || moving || !plan?.eligible || !title.trim() || !slug.trim()}
            onClick={() => void move()}
          >
            {moving && <Loader2 size={13} className="mr-1.5 animate-spin" />}
            Move to worktree
          </button>
        </div>
      </div>
    </div>
  )
}
