import { PanelLeft, PanelRight, SquareTerminal, TriangleAlert } from 'lucide-react'
import type { AppState, WorkspaceRoot } from '@shared/types'
import { cn, plural } from '@/lib/utils'
import { togglePanel, useUi } from '../uiStore'
import { UsageChips } from './UsageChips'

/** Dense bottom status bar: workspace · task · tests · terminals. */
export function StatusBar({
  workspace,
  state
}: {
  workspace: WorkspaceRoot
  state: AppState
}): React.JSX.Element {
  const ui = useUi()
  const activeTask = workspace.tasks.find(
    (t) => t.id === state.activeTaskId && t.status === 'active'
  )
  const outcomes = Object.values(state.testStatus)
  const passed = outcomes.filter((o) => o === 'passed').length
  const failed = outcomes.filter((o) => o === 'failed').length
  const terminals = ui.tabs.filter((t) => t.kind === 'terminal').length
  const dirtyRepos = workspace.repos.filter((r) => state.gitStatus[r.id]?.dirty).length
  const aheadCommits = workspace.repos.reduce(
    (count, repo) => count + (state.gitStatus[repo.id]?.ahead ?? 0),
    0
  )
  const conflicts = workspace.repos.reduce(
    (count, repo) => count + (state.gitStatus[repo.id]?.conflicted.length ?? 0),
    0
  )

  return (
    <footer className="flex h-6 shrink-0 items-center gap-4 border-t border-border bg-panel/80 px-3 font-mono text-[11px] text-muted-foreground">
      <span className="flex items-center gap-1">
        <button
          className={cn(
            'rounded px-1 hover:bg-accent hover:text-foreground',
            !ui.layout.leftCollapsed && 'text-foreground/80'
          )}
          title="Toggle sidebar (⌘B)"
          onClick={() => togglePanel('left')}
        >
          <PanelLeft size={13} />
        </button>
        <button
          className={cn(
            'rounded px-1 hover:bg-accent hover:text-foreground',
            !ui.layout.rightCollapsed && 'text-foreground/80'
          )}
          title="Toggle files/git panel (⌘⌥B)"
          onClick={() => togglePanel('right')}
        >
          <PanelRight size={13} />
        </button>
      </span>
      <span className="truncate" title={workspace.path}>
        {workspace.name}
      </span>
      <span>{workspace.repos.length} repos</span>
      {dirtyRepos > 0 && <span className="text-amber-400">{dirtyRepos} dirty</span>}
      {activeTask && (
        <span
          className="truncate text-foreground/80"
          title={`${activeTask.title} — switch to Primary with ⌘⇧P`}
        >
          task/{activeTask.slug}
        </span>
      )}
      {!activeTask && (
        <span
          className="rounded bg-amber-400/10 px-1.5 text-amber-300"
          title="Managed agents and edits use the live primary checkouts; switch to the last task with ⌘⇧P"
        >
          PRIMARY · LIVE CHECKOUT
        </span>
      )}
      {!activeTask && aheadCommits > 0 && <span>{aheadCommits} ahead</span>}
      {!activeTask && conflicts > 0 && (
        <span className="text-destructive">{conflicts} conflicted</span>
      )}
      <span className="ml-auto" />
      <UsageChips usage={state.usage ?? { providers: {} }} />
      {state.violations.length > 0 && (
        <span
          className="rounded bg-destructive/20 px-1.5 text-destructive"
          title={`Absolute-path git remote ops seen in terminals (shim bypass):\n${state.violations
            .slice(-5)
            .map((v) => `${v.ts} ${v.command}`)
            .join('\n')}`}
        >
          <TriangleAlert size={11} className="mr-0.5 inline-block align-[-1px]" />
          {state.violations.length} bypass
        </span>
      )}
      {failed > 0 && <span className="text-destructive">{failed} failed</span>}
      {passed > 0 && <span className="text-emerald-400">{passed} passed</span>}
      <span className="flex items-center gap-1" title={plural(terminals, 'open terminal')}>
        <SquareTerminal size={12} /> {terminals}
      </span>
    </footer>
  )
}
