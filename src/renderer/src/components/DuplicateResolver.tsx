import type { WorkspaceRoot } from '@shared/types'

/**
 * PRD requirement 8: when the same repo (by remote or name) exists at
 * multiple paths, the user must see every candidate and choose explicitly.
 * Nothing is picked silently.
 */
export function DuplicateResolver({ workspace }: { workspace: WorkspaceRoot }): React.JSX.Element | null {
  const unresolved = workspace.duplicateGroups.filter((g) => !g.resolution)
  if (unresolved.length === 0) return null

  async function choose(key: string, path: string): Promise<void> {
    await window.gris.invoke('repo:register', { workspaceId: workspace.id, path })
    await window.gris.invoke('repo:resolveDuplicate', {
      workspaceId: workspace.id,
      key,
      chosenPaths: [path]
    })
  }

  return (
    <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-4">
      <h3 className="mb-1 text-sm font-semibold text-amber-500">
        Duplicate repo candidates detected
      </h3>
      <p className="mb-3 text-xs text-muted-foreground">
        The same repository appears at multiple paths. Choose which checkout to register (or
        register more than one on purpose).
      </p>
      <div className="space-y-3">
        {unresolved.map((group) => (
          <div key={group.key} className="rounded-md border border-border bg-background/60 p-3">
            <div className="mb-2 font-mono text-xs text-muted-foreground">{group.key}</div>
            <ul className="space-y-1">
              {group.candidates.map((candidate) => (
                <li key={candidate.path} className="flex items-center justify-between gap-3">
                  <span className="truncate font-mono text-xs" title={candidate.path}>
                    {candidate.path}
                    {candidate.ignoredByParent && (
                      <span className="ml-2 text-muted-foreground">(gitignored)</span>
                    )}
                  </span>
                  <button
                    className="shrink-0 rounded bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground hover:opacity-90"
                    onClick={() => void choose(group.key, candidate.path)}
                  >
                    register this one
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  )
}
