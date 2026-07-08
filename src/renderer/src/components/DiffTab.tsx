import { Suspense, lazy, useEffect, useState } from 'react'
import type { FileVersions } from '@shared/types'
import type { GitDiffRequest } from '../uiStore'

const MonacoDiff = lazy(() => import('@/components/MonacoDiff'))

/**
 * Center-tab diff viewer for the git panel: fetches on mount, so switching
 * back to a working-copy diff always shows the file as it is NOW.
 */
export function DiffTab({
  workspaceId,
  request
}: {
  workspaceId: string
  request: GitDiffRequest
}): React.JSX.Element {
  const [versions, setVersions] = useState<FileVersions | null>(null)
  const [error, setError] = useState<string | null>(null)

  const requestKey = JSON.stringify(request)
  useEffect(() => {
    let cancelled = false
    setVersions(null)
    setError(null)
    const target = { workspaceId, repoId: request.repoId, worktreeId: request.worktreeId }
    const fetching =
      request.source.kind === 'commit'
        ? window.gris.invoke('git:commitFile', {
            ...target,
            sha: request.source.sha,
            path: request.path
          })
        : window.gris.invoke('git:fileDiff', {
            ...target,
            path: request.path,
            staged: request.source.staged
          })
    fetching
      .then((v) => {
        if (!cancelled) setVersions(v)
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e))
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, requestKey])

  if (error) return <p className="p-6 text-sm text-destructive">{error}</p>
  if (!versions) return <p className="p-6 text-sm text-muted-foreground">Loading diff…</p>
  if (versions.binary) {
    return <p className="p-6 text-sm text-muted-foreground">Binary file — no text diff.</p>
  }
  return (
    <Suspense fallback={<p className="p-6 text-sm text-muted-foreground">Loading diff editor…</p>}>
      <MonacoDiff path={request.path} before={versions.before} after={versions.after} />
    </Suspense>
  )
}
