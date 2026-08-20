import { useState } from 'react'
import type { AppState, CommandTarget, WorkspaceRoot } from '@shared/types'
import { CommandOutputGroups } from '@/components/CommandOutputGroups'
import { DuplicateResolver } from '@/components/DuplicateResolver'
import { AttentionSection, ActivitySection, DetectedSection, SessionsSection } from '@/components/OverviewSections'
import { RepoTable } from '@/components/RepoTable'
import { TaskPanel } from '@/components/TaskPanel'

function CommandBar({ workspace }: { workspace: WorkspaceRoot }): React.JSX.Element {
  const [command, setCommand] = useState('')
  const [scope, setScope] = useState('root')
  const [running, setRunning] = useState(false)

  async function run(): Promise<void> {
    if (!command.trim()) return
    const target: CommandTarget =
      scope === 'root'
        ? { kind: 'workspace-root' }
        : scope === 'all'
          ? { kind: 'all' }
          : { kind: 'repo', repoId: scope }
    setRunning(true)
    try {
      await window.gris.invoke('command:run', {
        workspaceId: workspace.id,
        target,
        command: command.trim(),
        kind: 'adhoc'
      })
    } finally {
      setRunning(false)
    }
  }

  return (
    <div className="flex items-center gap-2 rounded-lg border border-border bg-panel/50 p-2">
      <select
        className="rounded border border-input bg-transparent px-2 py-1 font-mono text-xs"
        value={scope}
        onChange={(e) => setScope(e.target.value)}
      >
        <option value="root">effective root</option>
        <option value="all">all repos</option>
        {workspace.repos.map((repo) => (
          <option key={repo.id} value={repo.id}>
            {repo.name}
          </option>
        ))}
      </select>
      <input
        className="min-w-0 flex-1 rounded border border-input bg-background/60 px-2 py-1 font-mono text-xs placeholder:text-muted-foreground/60"
        placeholder="run a command… (e.g. docker compose ps)"
        value={command}
        onChange={(e) => setCommand(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void run()
        }}
      />
      <button
        className="rounded bg-primary px-3 py-1 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-40"
        disabled={running || !command.trim()}
        onClick={() => void run()}
      >
        {running ? 'Running…' : 'Run'}
      </button>
    </div>
  )
}

function ContextPreferences({ workspace }: { workspace: WorkspaceRoot }): React.JSX.Element {
  return (
    <section className="flex items-center justify-between gap-4 rounded-lg border border-border bg-panel/50 p-3">
      <div className="min-w-0">
        <p className="text-xs font-medium">Startup context</p>
        <p className="mt-0.5 text-[11px] text-muted-foreground">
          Choose this workspace's checkout when Gris starts. Toggle Primary and the last task with{' '}
          <span className="font-mono text-foreground/80">⌘⇧P</span>.
        </p>
      </div>
      <select
        aria-label="Startup context"
        className="shrink-0 rounded border border-input bg-background px-2 py-1 font-mono text-xs"
        value={workspace.startupContext ?? 'last'}
        onChange={(event) =>
          void window.gris.invoke('workspace:setStartupContext', {
            workspaceId: workspace.id,
            startupContext: event.target.value as 'last' | 'primary'
          })
        }
      >
        <option value="last">Last context</option>
        <option value="primary">Primary</option>
      </select>
    </section>
  )
}

function WorktreeLocationPreference({
  workspace
}: {
  workspace: WorkspaceRoot
}): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const normalizedWorkspacePath = workspace.path.replace(/\/+$/, '')
  const insideOriginalProject =
    workspace.worktreesRootPath === normalizedWorkspacePath ||
    workspace.worktreesRootPath.startsWith(`${normalizedWorkspacePath}/`)

  async function updateLocation(mode: 'choose' | 'recommended'): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      if (mode === 'choose') {
        await window.gris.invoke('workspace:chooseWorktreesRoot', { workspaceId: workspace.id })
      } else {
        await window.gris.invoke('workspace:useRecommendedWorktreesRoot', {
          workspaceId: workspace.id
        })
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="rounded-lg border border-border bg-panel/50 p-3">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <p className="text-xs font-medium">Worktree location</p>
            <span className="rounded border border-border px-1.5 py-px text-[10px] text-muted-foreground">
              {insideOriginalProject ? 'inside original project' : 'outside original project'}
            </span>
          </div>
          <p
            className="mt-1 break-all font-mono text-[11px] text-muted-foreground"
            title={workspace.worktreesRootPath}
          >
            {workspace.worktreesRootPath}
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            Used by new tasks only. Existing worktrees stay at their recorded locations.
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          <button
            className="rounded border border-border px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
            disabled={busy}
            onClick={() => void updateLocation('recommended')}
          >
            Use recommended
          </button>
          <button
            className="rounded border border-border px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
            disabled={busy}
            onClick={() => void updateLocation('choose')}
          >
            {busy ? 'Updating…' : 'Change…'}
          </button>
        </div>
      </div>
      {error && <p className="mt-2 text-xs text-destructive">{error}</p>}
    </section>
  )
}

/** The overview tab: repo table, active tasks, scoped command runner. */
export function WorkspaceView({
  workspace,
  state
}: {
  workspace: WorkspaceRoot
  state: AppState
}): React.JSX.Element {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="truncate font-mono text-xs text-muted-foreground">{workspace.path}</p>
        <button
          className="shrink-0 rounded-md border border-border px-3 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
          onClick={() => void window.gris.invoke('workspace:refresh', { workspaceId: workspace.id })}
        >
          Refresh
        </button>
      </div>

      <ContextPreferences workspace={workspace} />
      <WorktreeLocationPreference workspace={workspace} />
      <DuplicateResolver workspace={workspace} />
      <DetectedSection workspace={workspace} />
      <RepoTable workspace={workspace} state={state} />
      <TaskPanel workspace={workspace} />
      <AttentionSection workspace={workspace} state={state} />
      {workspace.repos.length > 0 && <CommandBar workspace={workspace} />}
      <CommandOutputGroups workspace={workspace} state={state} />
      <ActivitySection workspace={workspace} state={state} />
      <SessionsSection workspace={workspace} state={state} />
    </div>
  )
}
