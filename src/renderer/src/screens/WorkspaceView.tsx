import { useState } from 'react'
import type { AppState, CommandTarget, WorkspaceRoot } from '@shared/types'
import { CommandOutputGroups } from '@/components/CommandOutputGroups'
import { DuplicateResolver } from '@/components/DuplicateResolver'
import { RepoTable } from '@/components/RepoTable'
import { TaskPanel } from '@/components/TaskPanel'
import { TaskWizard } from '@/components/TaskWizard'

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
    <div className="flex items-center gap-2 rounded-lg border border-border p-2">
      <select
        className="rounded border border-input bg-transparent px-2 py-1 text-xs"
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
        className="min-w-0 flex-1 rounded border border-input bg-transparent px-2 py-1 font-mono text-xs"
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

export function WorkspaceView({
  workspace,
  state,
  onReview
}: {
  workspace: WorkspaceRoot
  state: AppState
  onReview: (taskId: string) => void
}): React.JSX.Element {
  const [showWizard, setShowWizard] = useState(false)
  // paths already covered by an unresolved duplicate group render in the
  // resolver instead of the plain detected list
  const duplicatePaths = new Set(
    workspace.duplicateGroups.filter((g) => !g.resolution).flatMap((g) => g.candidates.map((c) => c.path))
  )
  const plainDetected = workspace.detectedUnregistered.filter((d) => !duplicatePaths.has(d.path))
  const rootRegistered = workspace.rootRepoId !== undefined

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-base font-semibold">{workspace.name}</h2>
          <p className="font-mono text-xs text-muted-foreground">{workspace.path}</p>
        </div>
        <div className="flex gap-2">
          {workspace.repos.length > 0 && (
            <button
              className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:opacity-90"
              onClick={() => setShowWizard(true)}
            >
              New task…
            </button>
          )}
          {!rootRegistered && (
            <button
              className="rounded-md border border-border px-3 py-1.5 text-xs hover:bg-accent"
              onClick={() =>
                void window.gris.invoke('repo:register', {
                  workspaceId: workspace.id,
                  path: workspace.path,
                  role: 'root'
                })
              }
            >
              Register root repo
            </button>
          )}
          <button
            className="rounded-md border border-border px-3 py-1.5 text-xs hover:bg-accent"
            onClick={() => void window.gris.invoke('workspace:refresh', { workspaceId: workspace.id })}
          >
            Refresh
          </button>
        </div>
      </div>

      <DuplicateResolver workspace={workspace} />
      <RepoTable workspace={workspace} state={state} />
      <TaskPanel workspace={workspace} onReview={onReview} />
      {workspace.repos.length > 0 && <CommandBar workspace={workspace} />}
      <CommandOutputGroups workspace={workspace} state={state} />
      {showWizard && <TaskWizard workspace={workspace} onClose={() => setShowWizard(false)} />}

      {plainDetected.length > 0 && (
        <div className="rounded-lg border border-border p-4">
          <h3 className="mb-1 text-sm font-semibold">Detected repos (unregistered)</h3>
          <p className="mb-3 text-xs text-muted-foreground">
            Protected boundaries — gris-ade and its agents will not edit inside these until you
            register them.
          </p>
          <ul className="space-y-1">
            {plainDetected.map((repo) => (
              <li key={repo.path} className="flex items-center justify-between gap-3">
                <span className="truncate font-mono text-xs" title={repo.path}>
                  {repo.name}
                  <span className="ml-2 text-muted-foreground">
                    {repo.path}
                    {repo.ignoredByParent && ' (gitignored)'}
                  </span>
                </span>
                <button
                  className="shrink-0 rounded bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground hover:opacity-90"
                  onClick={() =>
                    void window.gris.invoke('repo:register', {
                      workspaceId: workspace.id,
                      path: repo.path
                    })
                  }
                >
                  register
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
