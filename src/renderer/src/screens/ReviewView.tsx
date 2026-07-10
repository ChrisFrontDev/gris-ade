import { Suspense, lazy, useCallback, useEffect, useState } from 'react'
import { ArrowLeft, GitBranch } from 'lucide-react'
import type { TaskRecord, WorkspaceRoot } from '@shared/types'
import { isGeneratedPath } from '@shared/generated'
import { cn, plural } from '@/lib/utils'
import { BranchPicker } from '@/components/BranchPicker'
import { openGitPanel } from '../uiStore'

const MonacoDiff = lazy(() => import('@/components/MonacoDiff'))

interface RepoDiff {
  repoId: string
  repoName: string
  worktreeId: string
  files: Array<{
    path: string
    status: 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked'
    additions: number
    deletions: number
  }>
}

interface Selected {
  worktreeId: string
  path: string
  before: string
  after: string
  binary: boolean
}

/**
 * Per-repo grouped review (PRD requirement 7): a repo rail with per-file
 * +/- stats and a side-by-side Monaco diff. Never a flattened cross-repo
 * diff. Generated agent files are hidden behind a toggle.
 */
export function ReviewView({
  workspace,
  task,
  onClose
}: {
  workspace: WorkspaceRoot
  task: TaskRecord
  onClose: () => void
}): React.JSX.Element {
  const [repos, setRepos] = useState<RepoDiff[] | null>(null)
  const [showGenerated, setShowGenerated] = useState(false)
  const [selected, setSelected] = useState<Selected | null>(null)
  /** view-only comparison overrides: worktreeId → ref. Never mutates the task. */
  const [baseOverrides, setBaseOverrides] = useState<Record<string, string>>({})
  const [pickingBase, setPickingBase] = useState<{ worktreeId: string; anchor: DOMRect } | null>(
    null
  )
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async (): Promise<void> => {
    try {
      const result = await window.gris.invoke('diff:task', {
        workspaceId: workspace.id,
        taskId: task.id,
        baseOverrides
      })
      setRepos(result.repos)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [workspace.id, task.id, baseOverrides])

  useEffect(() => {
    void refresh()
    setSelected(null)
  }, [refresh])

  async function select(worktreeId: string, path: string): Promise<void> {
    const versions = await window.gris.invoke('diff:file', {
      workspaceId: workspace.id,
      taskId: task.id,
      worktreeId,
      path,
      baseRef: baseOverrides[worktreeId]
    })
    setSelected({ worktreeId, path, ...versions })
  }

  const visibleRepos = repos?.map((repo) => ({
    ...repo,
    files: repo.files.filter((f) => showGenerated || !isGeneratedPath(f.path))
  }))

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-11 shrink-0 items-center gap-3 border-b border-border px-4">
        <button
          className="rounded-md border border-border px-3 py-1 text-xs hover:bg-accent"
          onClick={onClose}
        >
          <span className="inline-flex items-center gap-1">
            <ArrowLeft size={12} /> Back
          </span>
        </button>
        <h2 className="text-[15px] font-semibold">Review — {task.title}</h2>
        <label className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={showGenerated}
            onChange={(e) => setShowGenerated(e.target.checked)}
          />
          show generated agent files
        </label>
        <button
          className="rounded-md border border-border px-3 py-1 text-xs hover:bg-accent"
          onClick={() => void refresh()}
        >
          Refresh
        </button>
      </div>

      <div className="flex min-h-0 flex-1">
        <aside className="w-72 shrink-0 overflow-y-auto border-r border-border p-3">
          {error && (
            <p className="mb-2 rounded bg-destructive/10 p-2 text-xs text-destructive">{error}</p>
          )}
          {!visibleRepos ? (
            <p className="text-xs text-muted-foreground">Collecting diffs…</p>
          ) : visibleRepos.every((r) => r.files.length === 0) ? (
            <p className="text-xs text-muted-foreground">No changes in this task yet.</p>
          ) : (
            visibleRepos.map((repo) => {
              const worktree = task.worktrees.find((wt) => wt.id === repo.worktreeId)
              const recordedBase =
                worktree?.baseRef ??
                workspace.repos.find((r) => r.id === repo.repoId)?.baseBranch ??
                'main'
              const override = baseOverrides[repo.worktreeId]
              const baseRef = override ?? recordedBase
              return (
              <div key={repo.repoId} className="mb-4">
                <h3 className="mb-1 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide">
                  <span className="whitespace-nowrap">{repo.repoName}</span>
                  <span className="font-normal normal-case text-muted-foreground">
                    {plural(repo.files.length, 'file')} · +
                    {repo.files.reduce((n, f) => n + f.additions, 0)} −
                    {repo.files.reduce((n, f) => n + f.deletions, 0)}
                  </span>
                  <button
                    className="rounded px-1 py-0.5 font-normal normal-case text-muted-foreground hover:bg-accent hover:text-foreground"
                    title="Open this worktree in source control (stage, commit, push)"
                    onClick={() => {
                      void window.gris.invoke('task:setActive', {
                        workspaceId: workspace.id,
                        taskId: task.id
                      })
                      openGitPanel(workspace.id, {
                        repoId: repo.repoId,
                        worktreeId: repo.worktreeId
                      })
                    }}
                  >
                    <GitBranch size={11} />
                  </button>
                  <button
                    className={cn(
                      'ml-auto rounded px-1.5 py-0.5 font-mono text-[10px] font-normal normal-case',
                      override
                        ? 'bg-primary/20 text-primary'
                        : 'bg-accent text-muted-foreground hover:text-foreground'
                    )}
                    title={
                      (override
                        ? `comparing against '${override}' (view override — task base is '${recordedBase}')`
                        : `changes compared against merge-base(${baseRef}, HEAD)`) +
                      '\nclick to pick another ref (compare once or set as base)'
                    }
                    onClick={(e) =>
                      setPickingBase({
                        worktreeId: repo.worktreeId,
                        anchor: e.currentTarget.getBoundingClientRect()
                      })
                    }
                  >
                    vs {baseRef}
                    {override && ' *'}
                  </button>
                  {pickingBase?.worktreeId === repo.worktreeId && (
                    <BranchPicker
                      target={{
                        workspaceId: workspace.id,
                        repoId: repo.repoId,
                        worktreeId: repo.worktreeId
                      }}
                      current={baseRef}
                      anchor={pickingBase.anchor}
                      allowOnce
                      onPick={async (ref, mode) => {
                        if (mode === 'set') {
                          await window.gris.invoke('worktree:setBaseRef', {
                            workspaceId: workspace.id,
                            taskId: task.id,
                            worktreeId: repo.worktreeId,
                            baseRef: ref
                          })
                          // the persisted base is now authoritative — drop any stale lens
                          setBaseOverrides((prev) => {
                            const next = { ...prev }
                            delete next[repo.worktreeId]
                            return next
                          })
                        } else {
                          setBaseOverrides((prev) => {
                            const next = { ...prev }
                            if (ref === recordedBase) delete next[repo.worktreeId]
                            else next[repo.worktreeId] = ref
                            return next
                          })
                        }
                      }}
                      onClose={() => setPickingBase(null)}
                    />
                  )}
                </h3>
                <ul>
                  {repo.files.map((file) => {
                    const segments = file.path.split('/')
                    const name = segments[segments.length - 1]
                    const dir = segments.slice(0, -1).join('/')
                    return (
                      <li key={file.path}>
                        <button
                          className={cn(
                            'flex w-full min-w-0 items-baseline gap-1.5 rounded px-2 py-1 text-left font-mono text-xs hover:bg-accent',
                            selected?.worktreeId === repo.worktreeId &&
                              selected?.path === file.path &&
                              'bg-accent'
                          )}
                          title={file.path}
                          onClick={() => void select(repo.worktreeId, file.path)}
                        >
                          <span className="shrink-0 truncate">{name}</span>
                          {dir && (
                            <span className="min-w-0 truncate text-[10px] text-muted-foreground/70">
                              {dir}
                            </span>
                          )}
                          <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">
                            +{file.additions} −{file.deletions}
                          </span>
                          <span
                            className={cn(
                              'inline-block w-3 shrink-0 text-center',
                              file.status === 'added' || file.status === 'untracked'
                                ? 'text-emerald-500'
                                : file.status === 'deleted'
                                  ? 'text-destructive'
                                  : 'text-amber-500'
                            )}
                          >
                            {file.status === 'untracked' ? 'U' : file.status[0].toUpperCase()}
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </div>
              )
            })
          )}
        </aside>

        <main className="min-w-0 flex-1">
          {selected ? (
            selected.binary ? (
              <p className="p-6 text-sm text-muted-foreground">Binary file — no text diff.</p>
            ) : (
              <Suspense
                fallback={<p className="p-6 text-sm text-muted-foreground">Loading diff editor…</p>}
              >
                <MonacoDiff path={selected.path} before={selected.before} after={selected.after} />
              </Suspense>
            )
          ) : (
            <p className="p-6 text-sm text-muted-foreground">Select a file to see its diff.</p>
          )}
        </main>
      </div>
    </div>
  )
}
