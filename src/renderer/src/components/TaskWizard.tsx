import { useCallback, useEffect, useMemo, useState } from 'react'
import type {
  RepoTaskAction,
  RepoTaskPlan,
  RepoTaskSpec,
  WorkspaceRoot,
  WorktreesRootStatus
} from '@shared/types'

interface RepoOverride {
  branch?: string
  baseRef?: string
  action?: RepoTaskAction
}

function slugify(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
}

/**
 * Task creation: pick repos → read-only preflight surfaces collisions as
 * choices → create. Repos with unresolved hard conflicts block creation;
 * nothing is silently reused or overwritten.
 */
export function TaskWizard({
  workspace,
  onClose
}: {
  workspace: WorkspaceRoot
  onClose: () => void
}): React.JSX.Element {
  const [title, setTitle] = useState('')
  const [slugEdited, setSlugEdited] = useState(false)
  const [slug, setSlug] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [plan, setPlan] = useState<RepoTaskPlan[] | null>(null)
  const [worktreesRoot, setWorktreesRoot] = useState<WorktreesRootStatus | null>(null)
  const [overrides, setOverrides] = useState<Record<string, RepoOverride>>({})
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const effectiveSlug = slugEdited ? slug : slugify(title)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !creating) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, creating])

  const refreshPlan = useCallback(async (): Promise<void> => {
    if (!effectiveSlug || selected.size === 0) {
      setPlan(null)
      setWorktreesRoot(null)
      return
    }
    const result = await window.gris.invoke('task:plan', {
      workspaceId: workspace.id,
      slug: effectiveSlug,
      repoIds: [...selected]
    })
    setPlan(result.repos)
    setWorktreesRoot(result.worktreesRoot)
  }, [workspace.id, effectiveSlug, selected])

  useEffect(() => {
    const t = setTimeout(() => void refreshPlan(), 300)
    return () => clearTimeout(t)
  }, [refreshPlan])

  const specs: RepoTaskSpec[] | null = useMemo(() => {
    if (!plan) return null
    const result: RepoTaskSpec[] = []
    for (const repoPlan of plan) {
      const override = overrides[repoPlan.repoId] ?? {}
      const branch = override.branch ?? repoPlan.suggestedBranch
      let action: RepoTaskAction = override.action ?? 'create'

      if (repoPlan.pathExists) {
        if (!repoPlan.pathIsWorktreeOfRepo) return null // hard block: foreign dir at path
        if (action === 'create') return null // must explicitly choose attach
      }
      if (repoPlan.branchExists && branch === repoPlan.suggestedBranch && action === 'create') {
        return null // must rename or explicitly reuse
      }
      if (repoPlan.detachedHead && !override.baseRef) return null // must pick a base ref

      result.push({
        repoId: repoPlan.repoId,
        branch,
        baseRef: override.baseRef ?? repoPlan.baseRef,
        action
      })
    }
    return result
  }, [plan, overrides])

  async function create(): Promise<void> {
    if (!specs) return
    setCreating(true)
    setError(null)
    try {
      await window.gris.invoke('task:create', {
        workspaceId: workspace.id,
        title: title || effectiveSlug,
        slug: effectiveSlug,
        specs
      })
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setCreating(false)
    }
  }

  function setOverride(repoId: string, patch: RepoOverride): void {
    setOverrides((prev) => ({ ...prev, [repoId]: { ...prev[repoId], ...patch } }))
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6">
      <div className="max-h-full w-[720px] overflow-y-auto rounded-xl border border-border bg-card p-5 shadow-2xl">
        <h2 className="mb-4 text-base font-semibold">New task</h2>

        <div className="mb-4 grid grid-cols-2 gap-3">
          <label className="text-xs text-muted-foreground">
            Title
            <input
              className="mt-1 w-full rounded-md border border-input bg-transparent px-2 py-1.5 text-sm text-foreground focus:border-ring focus:outline-none"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Add SSO login"
              autoFocus
            />
          </label>
          <label className="text-xs text-muted-foreground">
            Slug
            <input
              className="mt-1 w-full rounded-md border border-input bg-transparent px-2 py-1.5 font-mono text-sm text-foreground focus:border-ring focus:outline-none"
              value={effectiveSlug}
              onChange={(e) => {
                setSlugEdited(true)
                setSlug(slugify(e.target.value))
              }}
            />
          </label>
        </div>

        {worktreesRoot?.error && (
          <p className="mb-4 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
            {worktreesRoot.error}
          </p>
        )}

        {worktreesRoot?.requiresExclusion && !worktreesRoot.excluded && (
          <div className="mb-4 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
            <p className="mb-2">
              <span className="font-semibold text-amber-500">
                '{worktreesRoot.rootPath}' is not excluded
              </span>{' '}
              from the root repo's version control. Worktrees cannot be created until it is.
            </p>
            <div className="flex gap-2">
              {(['gitignore', 'exclude'] as const).map((mode) => (
                <button
                  key={mode}
                  className="rounded border border-border px-2 py-1 hover:bg-accent"
                  onClick={() =>
                    void window.gris
                      .invoke('task:excludeWorktreesRoot', { workspaceId: workspace.id, mode })
                      .then(refreshPlan)
                  }
                >
                  {mode === 'gitignore' ? 'Add to .gitignore (shared)' : 'Add to .git/info/exclude (local)'}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="mb-4 space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Repos in scope
              <span className="ml-2 normal-case tracking-normal">
                {selected.size}/{workspace.repos.length}
              </span>
            </p>
            <div className="flex gap-1">
              <button
                className="rounded border border-border px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
                disabled={selected.size === workspace.repos.length}
                onClick={() => setSelected(new Set(workspace.repos.map((r) => r.id)))}
              >
                select all
              </button>
              <button
                className="rounded border border-border px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
                disabled={selected.size === 0}
                onClick={() => setSelected(new Set())}
              >
                clear
              </button>
            </div>
          </div>
          {workspace.repos.map((repo) => {
            const repoPlan = plan?.find((p) => p.repoId === repo.id)
            const override = overrides[repo.id] ?? {}
            const isSelected = selected.has(repo.id)
            return (
              <div key={repo.id} className="rounded-md border border-border p-2">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={isSelected}
                    onChange={(e) => {
                      const next = new Set(selected)
                      if (e.target.checked) next.add(repo.id)
                      else next.delete(repo.id)
                      setSelected(next)
                    }}
                  />
                  <span className="font-medium">{repo.name}</span>
                  {repo.relPath !== repo.name && (
                    <span className="font-mono text-xs text-muted-foreground">{repo.relPath}</span>
                  )}
                </label>

                {isSelected && repoPlan && (
                  <div className="mt-2 space-y-2 pl-6">
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-muted-foreground">branch</span>
                      <input
                        className="rounded border border-input bg-transparent px-2 py-0.5 font-mono text-xs focus:border-ring focus:outline-none"
                        value={override.branch ?? repoPlan.suggestedBranch}
                        onChange={(e) => setOverride(repo.id, { branch: e.target.value })}
                      />
                      <span className="text-xs text-muted-foreground">from</span>
                      <input
                        className="w-28 rounded border border-input bg-transparent px-2 py-0.5 font-mono text-xs focus:border-ring focus:outline-none"
                        value={override.baseRef ?? repoPlan.baseRef}
                        onChange={(e) => setOverride(repo.id, { baseRef: e.target.value })}
                      />
                    </div>

                    {repoPlan.branchExists &&
                      (override.branch ?? repoPlan.suggestedBranch) === repoPlan.suggestedBranch && (
                        <div className="rounded bg-amber-500/10 p-2 text-xs">
                          <span className="text-amber-500">
                            Branch '{repoPlan.suggestedBranch}' already exists.
                          </span>{' '}
                          Rename it above, or{' '}
                          <label className="inline-flex items-center gap-1">
                            <input
                              type="checkbox"
                              checked={override.action === 'reuse-branch'}
                              onChange={(e) =>
                                setOverride(repo.id, {
                                  action: e.target.checked ? 'reuse-branch' : 'create'
                                })
                              }
                            />
                            reuse the existing branch
                          </label>
                        </div>
                      )}

                    {repoPlan.pathExists && repoPlan.pathIsWorktreeOfRepo && (
                      <div className="rounded bg-amber-500/10 p-2 text-xs">
                        <span className="text-amber-500">
                          A worktree already exists at {repoPlan.worktreePath}.
                        </span>{' '}
                        <label className="inline-flex items-center gap-1">
                          <input
                            type="checkbox"
                            checked={override.action === 'attach'}
                            onChange={(e) =>
                              setOverride(repo.id, { action: e.target.checked ? 'attach' : 'create' })
                            }
                          />
                          attach it to this task
                        </label>
                      </div>
                    )}

                    {repoPlan.pathExists && !repoPlan.pathIsWorktreeOfRepo && (
                      <p className="rounded bg-destructive/10 p-2 text-xs text-destructive">
                        {repoPlan.worktreePath} exists but is not a worktree of this repo. Pick a
                        different slug — gris-ade never overwrites.
                      </p>
                    )}

                    {repoPlan.detachedHead && !override.baseRef && (
                      <p className="rounded bg-amber-500/10 p-2 text-xs text-amber-500">
                        Repo is in detached HEAD — enter an explicit base ref above.
                      </p>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>

        {error && <p className="mb-3 rounded bg-destructive/10 p-2 text-xs text-destructive">{error}</p>}

        <div className="flex justify-end gap-2">
          <button
            className="rounded-md border border-border px-3 py-1.5 text-sm hover:bg-accent"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            className="rounded-md bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
            disabled={!specs || !worktreesRoot?.ready || creating || !effectiveSlug}
            onClick={() => void create()}
          >
            {creating
              ? 'Creating…'
              : selected.size === 0
                ? 'Create worktrees'
                : `Create ${selected.size} worktree(s)`}
          </button>
        </div>
      </div>
    </div>
  )
}
