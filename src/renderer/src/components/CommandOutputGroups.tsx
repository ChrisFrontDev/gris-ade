import type { AppState, WorkspaceRoot } from '@shared/types'
import { cn } from '@/lib/utils'

/** Grouped output of the most recent scoped command run — one block per
 *  target, never a flattened stream (PRD requirement 5). */
export function CommandOutputGroups({
  workspace,
  state
}: {
  workspace: WorkspaceRoot
  state: AppState
}): React.JSX.Element | null {
  const run = state.lastCommandRun
  if (!run) return null

  return (
    <div className="rounded-lg border border-border p-4">
      <div className="mb-2 flex items-center gap-2">
        <h3 className="text-sm font-semibold">
          <span className="font-mono">{run.label}</span>
        </h3>
        <span className="text-xs text-muted-foreground">
          {run.finished ? `${run.results.length} target(s)` : 'running…'}
        </span>
      </div>
      <div className="space-y-2">
        {run.results.map((result, i) => {
          const repo = result.repoId
            ? workspace.repos.find((r) => r.id === result.repoId)
            : undefined
          const ok = result.exitCode === 0
          return (
            <details key={i} className="rounded-md border border-border/60">
              <summary className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-xs">
                <span
                  className={cn(
                    'rounded px-1.5 py-0.5',
                    result.exitCode === null
                      ? 'bg-accent text-accent-foreground'
                      : ok
                        ? 'bg-emerald-500/15 text-emerald-500'
                        : 'bg-destructive/20 text-destructive'
                  )}
                >
                  {result.exitCode === null ? 'skipped' : ok ? 'exit 0' : `exit ${result.exitCode}`}
                </span>
                <span className="font-medium">{repo?.name ?? 'workspace root'}</span>
                <span className="truncate font-mono text-muted-foreground" title={result.cwd}>
                  {result.cwd}
                </span>
                <span className="ml-auto text-muted-foreground">{result.durationMs}ms</span>
              </summary>
              <pre className="max-h-64 overflow-auto border-t border-border/60 p-3 text-xs leading-relaxed">
                {result.stdout}
                {result.stderr && <span className="text-destructive">{result.stderr}</span>}
              </pre>
            </details>
          )
        })}
      </div>
    </div>
  )
}
