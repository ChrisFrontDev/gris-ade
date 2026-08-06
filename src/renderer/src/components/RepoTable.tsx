import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { AppState, RepoRole, RepositoryRecord, WorkspaceRoot } from '@shared/types'
import { repoColor } from '@/lib/repoHue'
import { repoStatusView } from '@/lib/repoStatusView'
import { Chip } from './Chip'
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
  // the newest active task provides the Scope/Worktree columns; without one
  // those columns are pure placeholders, so we reclaim their width entirely
  const activeTask = [...workspace.tasks].reverse().find((t) => t.status === 'active')
  const showTaskCols = Boolean(activeTask)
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

  const headers = ['Repo', 'Remote', 'Role']
  if (showTaskCols) headers.push('Scope', 'Worktree')
  headers.push('Branch', 'Status', 'Tests', '')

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
            {headers.map((h) => (
              <th key={h} className="px-2.5 py-2 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {workspace.repos.map((repo) => {
            const status = state.gitStatus[repo.id]
            const statusView = repoStatusView(status, state.gitStatusErrors[repo.id])
            const isRoot = workspace.rootRepoId === repo.id
            return (
              <tr key={repo.id} className="border-b border-border/50 last:border-0">
                <td className="max-w-[180px] px-2.5 py-2 font-medium">
                  <span className="flex items-center gap-2 whitespace-nowrap">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ background: repoColor(repo.name) }}
                    />
                    <span className="truncate" title={repo.name}>
                      {repo.name}
                    </span>
                    {isRoot && <Chip title="commands with the 'root' target run here">root</Chip>}
                    {repo.relPath !== repo.name && (
                      <span
                        className="truncate font-mono text-xs font-normal text-muted-foreground"
                        title={repo.relPath}
                      >
                        {repo.relPath}
                      </span>
                    )}
                  </span>
                </td>
                <td
                  className="max-w-[130px] truncate px-2.5 py-2 font-mono text-xs text-muted-foreground"
                  title={repo.remoteUrl}
                >
                  {repo.remoteUrl ?? (
                    <span className="text-muted-foreground/40" title="no remote configured">
                      no remote
                    </span>
                  )}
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
                {showTaskCols && (
                  <td className="whitespace-nowrap px-2.5 py-2 text-xs text-muted-foreground">
                    {(activeTask && activeTask.repoScopes[repo.id]) ?? (
                      <span className="text-muted-foreground/40">—</span>
                    )}
                  </td>
                )}
                {showTaskCols && (
                  <td className="max-w-[180px] truncate whitespace-nowrap px-2.5 py-2 font-mono text-xs text-muted-foreground">
                  {(() => {
                    const worktree = activeTask?.worktrees.find((wt) => wt.repoId === repo.id)
                    if (!worktree)
                      return (
                        <span className="text-muted-foreground/40" title="no worktree for the active task">
                          —
                        </span>
                      )
                    return worktree.setupState === 'failed' ? (
                      <span className="text-destructive">setup failed</span>
                    ) : (
                      <span title={`${workspace.worktreesDir}/${activeTask!.slug}/${repo.name}`}>
                        {`${workspace.worktreesDir}/${activeTask!.slug}/${repo.name}`}
                      </span>
                    )
                  })()}
                  </td>
                )}
                <td className="whitespace-nowrap px-2.5 py-2 font-mono text-xs">
                  {(() => {
                    const worktree = activeTask?.worktrees.find(
                      (wt) => wt.repoId === repo.id && wt.setupState === 'ready'
                    )
                    if (worktree) return worktree.branch
                    if (statusView.kind === 'error')
                      return (
                        <span className="text-muted-foreground/40" title={statusView.message}>
                          —
                        </span>
                      )
                    if (statusView.kind === 'loading')
                      return <span className="text-muted-foreground/40">loading…</span>
                    return statusView.status.detached
                      ? 'detached HEAD'
                      : (statusView.status.branch ?? '—')
                  })()}
                </td>
                <td className="whitespace-nowrap px-2.5 py-2">
                  {statusView.kind === 'error' ? (
                    <Chip variant="danger" title={`git status failed: ${statusView.message}`}>
                      error
                    </Chip>
                  ) : statusView.kind === 'ready' ? (
                    <Chip
                      variant={statusView.status.dirty ? 'danger' : 'ok'}
                      title={`staged ${statusView.status.staged.length} · unstaged ${statusView.status.unstaged.length} · untracked ${statusView.status.untracked.length}`}
                    >
                      {statusView.status.dirty ? 'dirty' : 'clean'}
                    </Chip>
                  ) : (
                    <span className="text-xs text-muted-foreground/40">loading…</span>
                  )}
                </td>
                <td className="whitespace-nowrap px-2.5 py-2">
                  {(() => {
                    const outcome = state.testStatus[repo.id] ?? 'not-run'
                    return (
                      <Chip
                        variant={
                          outcome === 'passed' ? 'ok' : outcome === 'failed' ? 'danger' : 'neutral'
                        }
                      >
                        {outcome === 'not-run' ? 'not run' : outcome}
                      </Chip>
                    )
                  })()}
                </td>
                <td className="whitespace-nowrap px-2.5 py-2 text-right">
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
                      <span className="inline-flex items-center gap-0.5">
                        open <ChevronDown size={10} />
                      </span>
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
