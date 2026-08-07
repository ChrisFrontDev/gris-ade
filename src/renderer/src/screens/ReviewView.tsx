import { Suspense, lazy, useCallback, useEffect, useState } from 'react'
import { ArrowLeft, GitBranch } from 'lucide-react'
import type { AgentScope, GitTarget, WorkspaceRoot } from '@shared/types'
import { isGeneratedPath } from '@shared/generated'
import { cn, plural } from '@/lib/utils'
import { BranchPicker } from '@/components/BranchPicker'
import { openGitPanel } from '../uiStore'

const MonacoDiff = lazy(() => import('@/components/MonacoDiff'))

interface RepoDiff {
  repoId: string
  repoName: string
  target: GitTarget
  overrideKey?: string
  recordedBase?: string
  files: Array<{
    path: string
    status: 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked'
    additions: number
    deletions: number
  }>
}

interface Selected {
  overrideKey: string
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
  scope,
  agentSessionId,
  onClose
}: {
  workspace: WorkspaceRoot
  scope: AgentScope
  agentSessionId?: string
  onClose: () => void
}): React.JSX.Element {
  const task =
    scope.kind === 'task'
      ? workspace.tasks.find((candidate) => candidate.id === scope.taskId)
      : undefined
  const [repos, setRepos] = useState<RepoDiff[] | null>(null)
  const [showGenerated, setShowGenerated] = useState(false)
  const [wordWrap, setWordWrap] = useState(false)
  const [selected, setSelected] = useState<Selected | null>(null)
  /** view-only comparison overrides: response overrideKey → ref. */
  const [baseOverrides, setBaseOverrides] = useState<Record<string, string>>({})
  const [pickingBase, setPickingBase] = useState<{ overrideKey: string; anchor: DOMRect } | null>(
    null
  )
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async (): Promise<void> => {
    try {
      const result = agentSessionId
        ? await window.gris.invoke('diff:agent', { sessionId: agentSessionId })
        : await window.gris.invoke('diff:context', {
            workspaceId: workspace.id,
            scope,
            baseOverrides
          })
      setRepos(result.repos)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [agentSessionId, workspace.id, scope, baseOverrides])

  useEffect(() => {
    void refresh()
    setSelected(null)
  }, [refresh])

  async function select(repo: RepoDiff, path: string): Promise<void> {
    const versions = agentSessionId
      ? await window.gris.invoke('diff:agentFile', {
          sessionId: agentSessionId,
          target: repo.target,
          path
        })
      : await window.gris.invoke('diff:file', {
          target: repo.target,
          path,
          baseRef: baseOverrides[repo.overrideKey!] ?? repo.recordedBase!
        })
    setSelected({ overrideKey: repo.overrideKey ?? repo.repoId, path, ...versions })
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
        <h2
          className="min-w-0 truncate text-[15px] font-semibold"
          title={`${agentSessionId ? 'Review agent changes' : 'Review'} — ${scope.kind === 'primary' ? 'Primary checkouts' : (task?.title ?? scope.taskId)}`}
        >
          {agentSessionId ? 'Review agent changes' : 'Review'} —{' '}
          {scope.kind === 'primary' ? 'Primary checkouts' : (task?.title ?? scope.taskId)}
        </h2>
        <label className="ml-auto flex shrink-0 items-center gap-2 whitespace-nowrap text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={showGenerated}
            onChange={(e) => setShowGenerated(e.target.checked)}
          />
          show generated agent files
        </label>
        <label
          className="flex shrink-0 items-center gap-2 whitespace-nowrap text-xs text-muted-foreground"
          title="Wrap long diff lines instead of clipping them"
        >
          <input
            type="checkbox"
            checked={wordWrap}
            onChange={(e) => setWordWrap(e.target.checked)}
          />
          wrap lines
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
            <p className="text-xs text-muted-foreground">
              {scope.kind === 'primary'
                ? agentSessionId
                  ? 'No changes since this agent launched in Primary.'
                  : 'No changes in Primary checkouts.'
                : agentSessionId
                  ? 'No changes since this agent launched in the task.'
                  : 'No changes in this task yet.'}
            </p>
          ) : (
            visibleRepos.map((repo) => {
              const key = repo.overrideKey ?? repo.repoId
              const override = baseOverrides[key]
              const baseRef = override ?? repo.recordedBase
              return (
                <div key={repo.repoId} className="mb-4">
                  <h3 className="mb-1 flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wide">
                    <span className="min-w-0 max-w-full truncate" title={repo.repoName}>
                      {repo.repoName}
                    </span>
                    <span className="shrink-0 whitespace-nowrap font-normal normal-case text-muted-foreground">
                      {plural(repo.files.length, 'file')} · +
                      {repo.files.reduce((n, f) => n + f.additions, 0)} −
                      {repo.files.reduce((n, f) => n + f.deletions, 0)}
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                    <button
                      className="rounded px-1 py-0.5 font-normal normal-case text-muted-foreground hover:bg-accent hover:text-foreground"
                      title="Open this checkout in source control (stage, commit, push)"
                      onClick={() => {
                        void window.gris
                          .invoke('task:setActive', {
                            workspaceId: workspace.id,
                            taskId: scope.kind === 'task' ? scope.taskId : undefined
                          })
                          .then(() => openGitPanel(workspace.id, repo.target))
                      }}
                    >
                      <GitBranch size={11} />
                    </button>
                    {!agentSessionId && baseRef && (
                      <button
                        className={cn(
                          'rounded px-1.5 py-0.5 font-mono text-[10px] font-normal normal-case',
                          override
                            ? 'bg-primary/20 text-primary'
                            : 'bg-accent text-muted-foreground hover:text-foreground'
                        )}
                        title={
                          (override
                            ? `comparing against '${override}' (view override — recorded base is '${repo.recordedBase}')`
                            : `changes compared against merge-base(${baseRef}, HEAD)`) +
                          (scope.kind === 'task'
                            ? '\nclick to pick another ref (compare once or set as base)'
                            : '\nclick to compare against another ref')
                        }
                        onClick={(e) =>
                          setPickingBase({
                            overrideKey: key,
                            anchor: e.currentTarget.getBoundingClientRect()
                          })
                        }
                      >
                        vs {baseRef}
                        {override && ' *'}
                      </button>
                    )}
                    {!agentSessionId && pickingBase?.overrideKey === key && baseRef && (
                      <BranchPicker
                        target={repo.target}
                        current={baseRef}
                        anchor={pickingBase.anchor}
                        allowOnce
                        viewOnly={scope.kind === 'primary'}
                        onPick={async (ref, mode) => {
                          if (mode === 'set' && scope.kind === 'task' && repo.target.worktreeId) {
                            await window.gris.invoke('worktree:setBaseRef', {
                              workspaceId: workspace.id,
                              taskId: scope.taskId,
                              worktreeId: repo.target.worktreeId,
                              baseRef: ref
                            })
                            // the persisted base is now authoritative — drop any stale lens
                            setBaseOverrides((prev) => {
                              const next = { ...prev }
                              delete next[key]
                              return next
                            })
                          } else {
                            setBaseOverrides((prev) => {
                              const next = { ...prev }
                              if (ref === repo.recordedBase) delete next[key]
                              else next[key] = ref
                              return next
                            })
                          }
                        }}
                        onClose={() => setPickingBase(null)}
                      />
                    )}
                    </span>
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
                              selected?.overrideKey === key &&
                                selected?.path === file.path &&
                                'bg-accent'
                            )}
                            title={file.path}
                            onClick={() => void select(repo, file.path)}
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
                              {file.status === 'untracked'
                                ? 'U'
                                : file.status[0].toUpperCase()}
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
                <MonacoDiff
                  path={selected.path}
                  before={selected.before}
                  after={selected.after}
                  wordWrap={wordWrap}
                />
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
