import { useState } from 'react'
import type { AppState, WorkspaceRoot } from '@shared/types'
import { cn } from '@/lib/utils'
import { repoColor } from '@/lib/repoHue'
import { openMissionControl, openTerminalTab } from '../uiStore'

/**
 * Orca-style rail: every workspace listed, its registered repos nested
 * beneath (identity hue + live status), the active task's worktrees under
 * each repo, and detected-but-unregistered repos dimmed until registered.
 * Clicking a workspace makes it active; only the active one is expanded
 * by default.
 */
export function Sidebar({
  state,
  onNewTask
}: {
  state: AppState
  onNewTask: () => void
}): React.JSX.Element {
  const [pinnedOpen, setPinnedOpen] = useState<Set<string>>(new Set())

  function toggleExpand(workspaceId: string): void {
    setPinnedOpen((prev) => {
      const next = new Set(prev)
      if (next.has(workspaceId)) next.delete(workspaceId)
      else next.add(workspaceId)
      return next
    })
  }

  return (
    <aside className="flex w-64 shrink-0 flex-col border-r border-border bg-panel/60">
      {/* traffic-light row */}
      <div
        className="flex h-11 shrink-0 items-center pl-20 pr-3"
        style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
      >
        <span className="font-mono text-xs font-semibold tracking-widest text-muted-foreground">
          GRIS
        </span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        <div className="mb-1 flex items-center justify-between px-2 pt-2">
          <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            Workspaces
          </span>
          <div className="flex items-center gap-1">
            <button
              className="rounded px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
              title="Mission control — everything happening across workspaces (⌘⇧M)"
              onClick={openMissionControl}
            >
              ◎
            </button>
            <button
              className="rounded px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
              title="New task with linked worktrees (active workspace)"
              onClick={onNewTask}
            >
              + task
            </button>
            <button
              className="rounded px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
              title="Add workspace…"
              onClick={() => void window.gris.invoke('workspace:pickAndAdd', undefined)}
            >
              ⊕
            </button>
          </div>
        </div>

        {state.workspaces.map((workspace) => {
          const isActive = workspace.id === state.activeWorkspaceId
          const expanded = isActive || pinnedOpen.has(workspace.id)
          return (
            <WorkspaceSection
              key={workspace.id}
              workspace={workspace}
              state={state}
              isActive={isActive}
              expanded={expanded}
              onSelect={() => {
                if (isActive) toggleExpand(workspace.id)
                else void window.gris.invoke('workspace:setActive', { workspaceId: workspace.id })
              }}
              onChevron={() => toggleExpand(workspace.id)}
            />
          )
        })}

        {state.workspaces.length === 0 && (
          <p className="px-2 py-2 text-xs text-muted-foreground">No workspaces yet.</p>
        )}
      </div>
    </aside>
  )
}

function WorkspaceSection({
  workspace,
  state,
  isActive,
  expanded,
  onSelect,
  onChevron
}: {
  workspace: WorkspaceRoot
  state: AppState
  isActive: boolean
  expanded: boolean
  onSelect: () => void
  onChevron: () => void
}): React.JSX.Element {
  const [showDetected, setShowDetected] = useState(false)
  const activeTask = [...workspace.tasks].reverse().find((t) => t.status === 'active')
  const detected = workspace.detectedUnregistered
  const unresolvedDuplicates = workspace.duplicateGroups.filter((g) => !g.resolution).length

  async function openRepoTerminal(repoId: string, repoName: string): Promise<void> {
    const session = await window.gris.invoke('pty:openScoped', {
      workspaceId: workspace.id,
      repoId
    })
    openTerminalTab(workspace.id, { ...session, repoName })
  }

  return (
    <div className="mb-1">
      {/* workspace row */}
      <div
        className={cn(
          'group flex cursor-default items-center gap-1.5 rounded-md px-1.5 py-1.5',
          isActive ? 'bg-accent' : 'hover:bg-accent/60'
        )}
        onClick={onSelect}
        title={workspace.path}
      >
        <button
          className={cn(
            'w-3 shrink-0 text-center font-mono text-[10px] text-muted-foreground transition-transform hover:text-foreground',
            expanded && 'rotate-90'
          )}
          onClick={(e) => {
            e.stopPropagation()
            onChevron()
          }}
        >
          ›
        </button>
        <span
          className={cn(
            'truncate text-[13px] font-semibold',
            !isActive && 'text-muted-foreground'
          )}
        >
          {workspace.name}
        </span>
        <span className="ml-auto font-mono text-[10px] text-muted-foreground/70">
          {workspace.repos.length}
        </span>
      </div>

      {expanded && (
        <div className="ml-2 border-l border-border/60 pl-1.5">
          {workspace.repos.map((repo) => {
            const status = state.gitStatus[repo.id]
            const worktree = activeTask?.worktrees.find((wt) => wt.repoId === repo.id)
            const scope = activeTask?.repoScopes[repo.id]
            return (
              <div key={repo.id} className="mb-0.5">
                <div
                  className="group flex cursor-default items-center gap-2 rounded-md px-2 py-1 hover:bg-accent"
                  onDoubleClick={() => void openRepoTerminal(repo.id, repo.name)}
                  title={`${repo.path}\ndouble-click: open terminal`}
                >
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ background: repoColor(repo.name) }}
                  />
                  <span className="truncate text-[13px]">{repo.name}</span>
                  {status?.dirty && (
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400/90"
                      title="dirty"
                    />
                  )}
                  <span className="ml-auto hidden font-mono text-[10px] text-muted-foreground group-hover:inline">
                    {repo.role}
                  </span>
                </div>
                {worktree && scope === 'in-scope' && (
                  <div className="ml-4 flex items-center gap-2 rounded-md px-2 py-0.5 text-muted-foreground">
                    <span className="font-mono text-[11px]">⌥</span>
                    <span className="truncate font-mono text-[11px]">{worktree.branch}</span>
                    <span
                      className={cn(
                        'ml-auto rounded px-1 py-px font-mono text-[9px] uppercase',
                        worktree.setupState === 'ready' && 'bg-emerald-500/15 text-emerald-400',
                        worktree.setupState === 'failed' && 'bg-destructive/20 text-destructive',
                        worktree.setupState === 'pending' && 'bg-amber-500/15 text-amber-400'
                      )}
                    >
                      {worktree.origin === 'attached' ? 'attached' : worktree.setupState}
                    </span>
                  </div>
                )}
              </div>
            )
          })}

          {workspace.repos.length === 0 && (
            <p className="px-2 py-1 text-xs text-muted-foreground">no repos registered</p>
          )}

          {unresolvedDuplicates > 0 && (
            <div className="mx-1 mt-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-400">
              {unresolvedDuplicates} duplicate candidate{unresolvedDuplicates > 1 ? 's' : ''}
            </div>
          )}

          {detected.length > 0 && (
            <div className="mt-1">
              <button
                className="flex w-full items-center gap-1 px-2 py-0.5 text-[11px] text-muted-foreground hover:text-foreground"
                onClick={() => setShowDetected((v) => !v)}
              >
                <span className={cn('font-mono text-[10px] transition-transform', showDetected && 'rotate-90')}>
                  ›
                </span>
                {showDetected
                  ? 'detected (unregistered)'
                  : `${detected.length} detected repo${detected.length > 1 ? 's' : ''} hidden`}
              </button>
              {showDetected &&
                detected.map((d) => (
                  <div
                    key={d.path}
                    className="group flex items-center gap-2 rounded-md px-2 py-0.5 hover:bg-accent"
                  >
                    <span className="h-2 w-2 shrink-0 rounded-full border border-muted-foreground/40" />
                    <span className="ignored-entry truncate font-mono text-xs" title={d.path}>
                      {d.name}
                    </span>
                    <button
                      className="ml-auto hidden shrink-0 rounded bg-primary px-1.5 py-px text-[10px] font-medium text-primary-foreground group-hover:inline"
                      onClick={() =>
                        void window.gris.invoke('repo:register', {
                          workspaceId: workspace.id,
                          path: d.path
                        })
                      }
                    >
                      register
                    </button>
                  </div>
                ))}
            </div>
          )}

          {!workspace.rootRepoId && isActive && (
            <button
              className="mx-1 mt-1 w-[calc(100%-0.5rem)] rounded-md border border-border px-2 py-1 text-left text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
              onClick={() =>
                void window.gris.invoke('repo:register', {
                  workspaceId: workspace.id,
                  path: workspace.path,
                  role: 'root'
                })
              }
            >
              register root repo
            </button>
          )}
        </div>
      )}
    </div>
  )
}
