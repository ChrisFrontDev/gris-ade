import { useState } from 'react'
import type { AppState, RepoRole, RepositoryRecord, WorkspaceRoot } from '@shared/types'
import { cn } from '@/lib/utils'
import { repoColor } from '@/lib/repoHue'
import { CommandProfileEditor } from './CommandProfileEditor'
import { OpenInMenu } from './OpenInMenu'

const ROLES: RepoRole[] = [
  'root',
  'frontend',
  'backend',
  'docs',
  'infra',
  'sdk',
  'provider',
  'shared',
  'other'
]

/** The PRD's repo/worktree table. Worktree/Scope/Tests columns come alive in
 *  Phases 3–4; they render placeholders until then. */
export function RepoTable({
  workspace,
  state
}: {
  workspace: WorkspaceRoot
  state: AppState
}): React.JSX.Element {
  // the newest active task provides the Scope/Worktree columns
  const activeTask = [...workspace.tasks].reverse().find((t) => t.status === 'active')
  const [profileRepo, setProfileRepo] = useState<RepositoryRecord | null>(null)
  const [openMenu, setOpenMenu] = useState<{ path: string; anchor: DOMRect } | null>(null)
  if (workspace.repos.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-border p-6 text-sm text-muted-foreground">
        No repos registered yet. Register the detected repos below — registration is always
        explicit; nothing is auto-registered.
      </p>
    )
  }

  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      {profileRepo && (
        <CommandProfileEditor
          workspace={workspace}
          repo={profileRepo}
          onClose={() => setProfileRepo(null)}
        />
      )}
      {openMenu && (
        <OpenInMenu path={openMenu.path} anchor={openMenu.anchor} onClose={() => setOpenMenu(null)} />
      )}
      <table className="w-full text-left text-sm">
        <thead className="border-b border-border bg-secondary/50 text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            {['Repo', 'Path', 'Remote', 'Role', 'Scope', 'Worktree', 'Branch', 'Status', 'Tests', ''].map(
              (h) => (
                <th key={h} className="px-3 py-2 font-medium">
                  {h}
                </th>
              )
            )}
          </tr>
        </thead>
        <tbody>
          {workspace.repos.map((repo) => {
            const status = state.gitStatus[repo.id]
            const isRoot = workspace.rootRepoId === repo.id
            return (
              <tr key={repo.id} className="border-b border-border/50 last:border-0">
                <td className="px-3 py-2 font-medium">
                  <span className="flex items-center gap-2">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ background: repoColor(repo.name) }}
                    />
                    {repo.name}
                    {isRoot && (
                      <span className="rounded bg-accent px-1.5 py-0.5 text-[10px] uppercase text-accent-foreground">
                        root
                      </span>
                    )}
                  </span>
                </td>
                <td className="px-3 py-2 font-mono text-xs text-muted-foreground">{repo.relPath}</td>
                <td
                  className="max-w-[220px] truncate px-3 py-2 font-mono text-xs text-muted-foreground"
                  title={repo.remoteUrl}
                >
                  {repo.remoteUrl ?? '—'}
                </td>
                <td className="px-3 py-2">
                  <select
                    className="rounded border border-input bg-transparent px-1 py-0.5 text-xs"
                    value={repo.role}
                    onChange={(e) =>
                      void window.gris.invoke('repo:setRole', {
                        workspaceId: workspace.id,
                        repoId: repo.id,
                        role: e.target.value as RepoRole
                      })
                    }
                  >
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="px-3 py-2 text-xs text-muted-foreground">
                  {activeTask ? (activeTask.repoScopes[repo.id] ?? '—') : '—'}
                </td>
                <td className="px-3 py-2 font-mono text-xs text-muted-foreground">
                  {(() => {
                    const worktree = activeTask?.worktrees.find((wt) => wt.repoId === repo.id)
                    if (!worktree) return '—'
                    return worktree.setupState === 'failed'
                      ? 'setup failed'
                      : `${workspace.worktreesDir}/${activeTask!.slug}/${repo.name}`
                  })()}
                </td>
                <td className="px-3 py-2 font-mono text-xs">
                  {(() => {
                    const worktree = activeTask?.worktrees.find(
                      (wt) => wt.repoId === repo.id && wt.setupState === 'ready'
                    )
                    if (worktree) return worktree.branch
                    return status ? (status.detached ? 'detached HEAD' : (status.branch ?? '—')) : '…'
                  })()}
                </td>
                <td className="px-3 py-2">
                  {status ? (
                    <span
                      className={cn(
                        'rounded px-1.5 py-0.5 text-xs',
                        status.dirty
                          ? 'bg-destructive/20 text-destructive'
                          : 'bg-emerald-500/15 text-emerald-500'
                      )}
                      title={`staged ${status.staged.length} · unstaged ${status.unstaged.length} · untracked ${status.untracked.length}`}
                    >
                      {status.dirty ? 'dirty' : 'clean'}
                    </span>
                  ) : (
                    '…'
                  )}
                </td>
                <td className="px-3 py-2">
                  {(() => {
                    const outcome = state.testStatus[repo.id] ?? 'not-run'
                    return (
                      <span
                        className={cn(
                          'rounded px-1.5 py-0.5 text-xs',
                          outcome === 'passed' && 'bg-emerald-500/15 text-emerald-500',
                          outcome === 'failed' && 'bg-destructive/20 text-destructive',
                          outcome === 'not-run' && 'text-muted-foreground'
                        )}
                      >
                        {outcome}
                      </span>
                    )
                  })()}
                </td>
                <td className="px-3 py-2 text-right">
                  <div className="flex justify-end gap-2">
                    <button
                      className="text-xs text-muted-foreground hover:text-foreground"
                      title="Open this repo in Finder or a configured app"
                      onClick={(e) =>
                        setOpenMenu({
                          path: repo.path,
                          anchor: e.currentTarget.getBoundingClientRect()
                        })
                      }
                    >
                      open ▾
                    </button>
                    <button
                      className="text-xs text-muted-foreground hover:text-foreground"
                      onClick={() => setProfileRepo(repo)}
                    >
                      profile{repo.commandProfile.draft ? '*' : ''}
                    </button>
                    {repo.commandProfile.commands.test && (
                      <button
                        className="text-xs text-muted-foreground hover:text-foreground"
                        onClick={() =>
                          void window.gris.invoke('command:run', {
                            workspaceId: workspace.id,
                            target: { kind: 'repo', repoId: repo.id },
                            kind: 'test'
                          })
                        }
                      >
                        run tests
                      </button>
                    )}
                    <button
                      className="text-xs text-muted-foreground hover:text-destructive"
                      onClick={() =>
                        void window.gris.invoke('repo:unregister', {
                          workspaceId: workspace.id,
                          repoId: repo.id
                        })
                      }
                    >
                      unregister
                    </button>
                  </div>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
