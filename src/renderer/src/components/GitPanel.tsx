import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ChevronDown,
  Diff,
  Loader2,
  Sparkles,
  Upload
} from 'lucide-react'
import type {
  AppState,
  DiffFileEntry,
  GitBranchEntry,
  GitCommitEntry,
  GitTarget,
  RepoGitStatus,
  SyncResult,
  WorkspaceRoot
} from '@shared/types'
import { cn, plural } from '@/lib/utils'
import { repoColor } from '@/lib/repoHue'
import { openDiffTab, openTerminalTab, useUi } from '../uiStore'
import { BranchPicker } from './BranchPicker'
import { Chip } from './Chip'
import { PanelSwitch } from './PanelSwitch'

const LOG_PAGE = 30
const POLL_MS = 4000

type Section = 'changes' | 'branches' | 'commits'

interface Checkout {
  repoId: string
  repoName: string
  worktreeId?: string
  taskId?: string
  /** branch label for task worktrees */
  branch?: string
}

const checkoutKey = (c: Checkout): string => `${c.repoId}:${c.worktreeId ?? ''}`

/** friendly guidance per classified sync error — the raw stderr stays in the tooltip */
const SYNC_GUIDANCE: Record<Extract<SyncResult, { ok: false }>['code'], string> = {
  NO_UPSTREAM: 'No upstream branch — use "publish" to push and set one.',
  NEEDS_MERGE: 'Branches diverged — a fast-forward pull is not possible. Reconcile in a terminal.',
  REJECTED_NON_FF: 'Push rejected — the remote has commits you do not have. Pull first.',
  CONFLICTS: 'There are conflicts — resolve them in a terminal, then continue here.',
  AUTH: 'Authentication failed — check your credentials for this remote.',
  OTHER: 'Git reported an error.'
}

/**
 * Orca-style source-control sidebar that FOLLOWS the working context: the
 * selected task's worktrees, or the workspace's primary checkouts when no
 * task is selected. Per the PRD, nothing is ever aggregated across repos:
 * each group owns its commit box, sync buttons and history.
 */
export function GitPanel({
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
  const scope = activeTask?.id ?? 'workspace'
  const focus = ui.gitFocus[workspace.id]

  const checkouts = useMemo<Checkout[]>(() => {
    if (!activeTask) {
      return workspace.repos.map((r) => ({ repoId: r.id, repoName: r.name }))
    }
    return activeTask.worktrees
      .filter((wt) => wt.setupState === 'ready')
      .map((wt) => ({
        repoId: wt.repoId,
        repoName: workspace.repos.find((r) => r.id === wt.repoId)?.name ?? wt.repoId,
        worktreeId: wt.id,
        taskId: activeTask.id,
        branch: wt.branch
      }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace, scope])

  const [section, setSection] = useState<Section>('changes')
  const [statuses, setStatuses] = useState<
    Record<string, { status: RepoGitStatus; remote: string | null }>
  >({})
  /** checkoutKey → fetch error — failures must not read as a perpetual '…' */
  const [statusErrors, setStatusErrors] = useState<Record<string, string>>({})
  /** user overrides; without one, a group auto-expands when dirty or focused */
  const [expandOverrides, setExpandOverrides] = useState<Record<string, boolean>>({})

  const scopeKey = `${workspace.id}:${scope}`
  const refreshStatuses = useCallback(async (): Promise<void> => {
    // tagged-union results: a failed checkout drops any stale entry and
    // records its error — failure must not read as a perpetual '…'
    const results = await Promise.all(
      checkouts.map(async (c) => {
        const target: GitTarget = {
          workspaceId: workspace.id,
          repoId: c.repoId,
          worktreeId: c.worktreeId
        }
        const key = checkoutKey(c)
        try {
          return { key, res: await window.gris.invoke('git:status', target), error: undefined }
        } catch (e) {
          return { key, res: undefined, error: e instanceof Error ? e.message : String(e) }
        }
      })
    )
    setStatuses((prev) => {
      const next = { ...prev }
      for (const r of results) {
        if (r.res) next[r.key] = r.res
        else delete next[r.key]
      }
      return next
    })
    setStatusErrors((prev) => {
      const next = { ...prev }
      for (const r of results) {
        if (r.error) next[r.key] = r.error
        else delete next[r.key]
      }
      return next
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey, checkouts.map(checkoutKey).join(',')])

  useEffect(() => {
    setStatuses({})
    setStatusErrors({})
    setExpandOverrides({})
    void refreshStatuses()
  }, [scopeKey, refreshStatuses])

  // freshness: light status poll while visible + refetch on window focus
  useEffect(() => {
    const tick = (): void => {
      if (document.visibilityState === 'visible') void refreshStatuses()
    }
    const interval = setInterval(tick, POLL_MS)
    window.addEventListener('focus', tick)
    return () => {
      clearInterval(interval)
      window.removeEventListener('focus', tick)
    }
  }, [refreshStatuses])

  function isExpanded(c: Checkout): boolean {
    const key = checkoutKey(c)
    if (key in expandOverrides) return expandOverrides[key]
    if (checkouts.length === 1) return true
    if (focus && focus.repoId === c.repoId && focus.worktreeId === c.worktreeId) return true
    return !!statuses[key]?.status.dirty
  }

  const totals = checkouts.reduce(
    (n, c) => {
      const s = statuses[checkoutKey(c)]?.status
      if (!s) return n
      return {
        changed: n.changed + s.staged.length + s.unstaged.length + s.untracked.length,
        ahead: n.ahead + s.ahead
      }
    },
    { changed: 0, ahead: 0 }
  )

  return (
    <aside className="flex w-full flex-col border-l border-border bg-panel/60">
      <div
        className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-3"
        style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
      >
        <span className="truncate font-mono text-xs text-muted-foreground">{workspace.name}</span>
        <div className="ml-auto">
          <PanelSwitch />
        </div>
      </div>

      {/* context label — the panel follows the sidebar's task selection */}
      <div className="flex shrink-0 items-center gap-1.5 border-b border-border px-3 py-2">
        <span
          className="min-w-0 flex-1 truncate font-mono text-[11px]"
          title={
            activeTask
              ? `working context: task ${activeTask.slug} — select a task or 'primary' in the left sidebar to change it`
              : "working context: the repos' primary checkouts — select a task in the left sidebar to change it"
          }
        >
          {activeTask ? `task · ${activeTask.slug}` : 'primary checkouts'}
        </span>
        {totals.changed > 0 && (
          <span
            className="flex shrink-0 items-center gap-0.5 font-mono text-[10px] text-amber-500"
            title={`${plural(totals.changed, 'changed file')} across repos`}
          >
            <Diff size={9} />
            {totals.changed}
          </span>
        )}
        {totals.ahead > 0 && (
          <span className="shrink-0 font-mono text-[10px] text-muted-foreground" title="unpushed commits across repos">
            ↑{totals.ahead}
          </span>
        )}
      </div>

      {/* section tabs */}
      <div className="flex shrink-0 gap-1 border-b border-border px-2 py-1.5">
        {(['changes', 'branches', 'commits'] as const).map((s) => (
          <button
            key={s}
            className={cn(
              'rounded px-2 py-0.5 text-[11px] capitalize',
              section === s
                ? 'bg-accent text-foreground'
                : 'text-muted-foreground hover:text-foreground'
            )}
            onClick={() => setSection(s)}
          >
            {s}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {checkouts.length === 0 ? (
          <p className="p-2 text-xs text-muted-foreground">
            {!activeTask
              ? 'Register a repository in this workspace to use source control.'
              : 'This task has no ready worktrees.'}
          </p>
        ) : (
          checkouts.map((c) => (
            <RepoGroup
              key={`${scopeKey}:${checkoutKey(c)}`}
              workspace={workspace}
              checkout={c}
              section={section}
              status={statuses[checkoutKey(c)]?.status ?? null}
              statusError={statusErrors[checkoutKey(c)]}
              remote={statuses[checkoutKey(c)]?.remote ?? null}
              expanded={isExpanded(c)}
              onToggle={() =>
                setExpandOverrides((prev) => ({
                  ...prev,
                  [checkoutKey(c)]: !isExpanded(c)
                }))
              }
              onMutated={() => void refreshStatuses()}
            />
          ))
        )}
      </div>

      {state.pendingRemoteOps.some(
        (op) =>
          op.workspaceId === workspace.id &&
          (activeTask
            ? op.scope.kind === 'task' && op.scope.taskId === activeTask.id
            : op.scope.kind === 'primary')
      ) && (
        <div className="shrink-0 border-t border-border px-3 py-1.5 text-[10px] text-amber-400">
          agents are waiting on remote-op approvals — see the overview or mission control
        </div>
      )}
    </aside>
  )
}

/**
 * One repo's checkout: header row with live status, and when expanded its
 * own sync row, commit box, branch list and history for the active section.
 */
function RepoGroup({
  workspace,
  checkout,
  section,
  status,
  statusError,
  remote,
  expanded,
  onToggle,
  onMutated
}: {
  workspace: WorkspaceRoot
  checkout: Checkout
  section: Section
  status: RepoGitStatus | null
  statusError?: string
  remote: string | null
  expanded: boolean
  onToggle: () => void
  onMutated: () => void
}): React.JSX.Element {
  const target: GitTarget = {
    workspaceId: workspace.id,
    repoId: checkout.repoId,
    worktreeId: checkout.worktreeId
  }

  const [busy, setBusy] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [notice, setNotice] = useState<{
    kind: 'ok' | 'error'
    text: string
    detail?: string
  } | null>(null)
  const [message, setMessage] = useState('')
  const [amend, setAmend] = useState(false)
  const [newBranch, setNewBranch] = useState<string | null>(null)
  const [branches, setBranches] = useState<GitBranchEntry[] | null>(null)
  const [commits, setCommits] = useState<GitCommitEntry[] | null>(null)
  const [logExhausted, setLogExhausted] = useState(false)
  const [commitDetail, setCommitDetail] = useState<{ sha: string; files: DiffFileEntry[] } | null>(
    null
  )
  const [pullAnchor, setPullAnchor] = useState<DOMRect | null>(null)

  const refreshBranches = useCallback(async (): Promise<void> => {
    setBranches((await window.gris.invoke('git:branches', target)).branches)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace.id, checkout.repoId, checkout.worktreeId])

  const loadLog = useCallback(
    async (reset: boolean): Promise<void> => {
      const skip = reset ? 0 : (commits?.length ?? 0)
      const res = await window.gris.invoke('git:log', { ...target, limit: LOG_PAGE, skip })
      setCommits((prev) => (reset || !prev ? res.commits : [...prev, ...res.commits]))
      setLogExhausted(res.commits.length < LOG_PAGE)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [workspace.id, checkout.repoId, checkout.worktreeId, commits?.length]
  )

  // lazy per-section loads once the group is open
  useEffect(() => {
    if (!expanded) return
    if (section === 'branches' && branches === null) void refreshBranches()
    if (section === 'commits' && commits === null) void loadLog(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded, section])

  async function run(fn: () => Promise<void>): Promise<void> {
    setBusy(true)
    setNotice(null)
    try {
      await fn()
    } catch (e) {
      setNotice({ kind: 'error', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(false)
      onMutated()
      if (branches !== null) void refreshBranches()
      if (commits !== null) void loadLog(true)
    }
  }

  function handleSyncResult(verb: string, result: SyncResult): void {
    if (result.ok) {
      setNotice({
        kind: 'ok',
        text: `${verb} ok${result.output ? ` — ${result.output.split('\n')[0]}` : ''}`
      })
    } else {
      setNotice({ kind: 'error', text: SYNC_GUIDANCE[result.code], detail: result.message })
    }
  }

  // outside run(): generation mutates nothing, so no status refresh needed,
  // and staging/committing stays usable while it thinks
  async function generateMessage(): Promise<void> {
    setGenerating(true)
    setNotice(null)
    try {
      const res = await window.gris.invoke('git:generateCommitMessage', target)
      setMessage(res.message)
    } catch (e) {
      setNotice({ kind: 'error', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setGenerating(false)
    }
  }

  async function openTerminalHere(): Promise<void> {
    const session = await window.gris.invoke('pty:openScoped', {
      workspaceId: workspace.id,
      repoId: checkout.repoId,
      taskId: checkout.taskId
    })
    openTerminalTab(workspace.id, { ...session, repoName: checkout.repoName }, checkout.taskId)
  }

  function showFile(path: string, staged: boolean): void {
    openDiffTab(
      workspace.id,
      {
        repoId: checkout.repoId,
        worktreeId: checkout.worktreeId,
        path,
        source: { kind: 'working', staged }
      },
      checkout.repoName,
      checkout.taskId
    )
  }

  function showCommitFile(sha: string, path: string): void {
    openDiffTab(
      workspace.id,
      {
        repoId: checkout.repoId,
        worktreeId: checkout.worktreeId,
        path,
        source: { kind: 'commit', sha }
      },
      checkout.repoName,
      checkout.taskId
    )
  }

  async function selectCommit(sha: string): Promise<void> {
    if (commitDetail?.sha === sha) {
      setCommitDetail(null)
      return
    }
    const res = await window.gris.invoke('git:commitFiles', { ...target, sha })
    setCommitDetail({ sha, files: res.files })
  }

  const changedCount = status
    ? status.staged.length + status.unstaged.length + status.untracked.length
    : 0
  const canCommit = !!status && (status.staged.length > 0 || amend) && message.trim() !== ''

  return (
    <div className="mb-2 rounded-md border border-border">
      <button
        className="flex w-full items-center gap-1.5 rounded-t-md px-2 py-1.5 text-left hover:bg-accent"
        onClick={onToggle}
      >
        <span
          className={cn(
            'w-3 shrink-0 text-center font-mono text-[10px] text-muted-foreground transition-transform',
            expanded && 'rotate-90'
          )}
        >
          ›
        </span>
        <span
          className="h-2 w-2 shrink-0 rounded-full"
          style={{ background: repoColor(checkout.repoName) }}
        />
        <span className="truncate text-xs font-medium">{checkout.repoName}</span>
        <span className="truncate font-mono text-[10px] text-muted-foreground">
          {statusError && !status
            ? 'unavailable'
            : status?.detached
              ? `detached @ ${status.headSha.slice(0, 7)}`
              : (checkout.branch ?? status?.branch ?? '…')}
        </span>
        {statusError && (
          <span
            className="shrink-0 font-mono text-[10px] font-semibold text-destructive"
            title={`git status failed: ${statusError}`}
          >
            !
          </span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-1.5 font-mono text-[10px] text-muted-foreground">
          {changedCount > 0 && (
            <span className="flex items-center gap-0.5 text-amber-500" title={plural(changedCount, 'changed file')}>
              <Diff size={9} />
              {changedCount}
            </span>
          )}
          {status?.hasUpstream && (status.ahead > 0 || status.behind > 0) && (
            <span className="flex items-center" title={`${status.ahead} ahead · ${status.behind} behind upstream`}>
              <ArrowUp size={9} />
              {status.ahead}
              <ArrowDown size={9} className="ml-1" />
              {status.behind}
            </span>
          )}
          {status?.conflicted.length ? <span className="text-destructive">!</span> : null}
        </span>
      </button>

      {expanded && (
        <div className="border-t border-border p-2">
          {/* per-repo sync row */}
          <div className="mb-2 flex items-center gap-1.5 text-[11px]">
            <span
              className="truncate font-mono text-[10px] text-muted-foreground"
              title={status?.upstream ?? undefined}
            >
              {remote === null
                ? 'no remote'
                : status?.hasUpstream
                  ? `vs ${status.upstream}`
                  : 'not published'}
            </span>
            {remote !== null && (
              <div className="ml-auto flex items-center gap-1">
                <SyncButton
                  label={
                    <>
                      <ArrowDownToLine size={10} /> fetch
                    </>
                  }
                  title="git fetch --prune"
                  disabled={busy}
                  onClick={() =>
                    void run(async () =>
                      handleSyncResult('Fetch', await window.gris.invoke('git:fetch', target))
                    )
                  }
                />
                <SyncButton
                  label={
                    <>
                      <ArrowDown size={10} /> pull
                    </>
                  }
                  title={status?.hasUpstream ? 'git pull --ff-only' : 'no upstream to pull from'}
                  disabled={busy || !status?.hasUpstream}
                  onClick={() =>
                    void run(async () =>
                      handleSyncResult('Pull', await window.gris.invoke('git:pull', target))
                    )
                  }
                />
                <SyncButton
                  label={<ChevronDown size={10} />}
                  title="pull from a specific branch (git pull --ff-only <remote> <branch>)"
                  disabled={busy}
                  onClick={(e) => setPullAnchor(e.currentTarget.getBoundingClientRect())}
                />
                {pullAnchor && (
                  <BranchPicker
                    target={target}
                    current={status?.upstream ?? ''}
                    anchor={pullAnchor}
                    includeRemotes
                    onPick={async (ref) => {
                      await run(async () =>
                        handleSyncResult(
                          'Pull',
                          await window.gris.invoke('git:pull', { ...target, fromBranch: ref })
                        )
                      )
                    }}
                    onClose={() => setPullAnchor(null)}
                  />
                )}
                {status?.hasUpstream ? (
                  <SyncButton
                    label={
                      <>
                        <ArrowUp size={10} /> push
                        {status.ahead > 0 ? ` ${status.ahead}` : ''}
                      </>
                    }
                    title={status.detached ? 'cannot push a detached HEAD' : 'git push'}
                    disabled={busy || status.detached}
                    onClick={() =>
                      void run(async () =>
                        handleSyncResult('Push', await window.gris.invoke('git:push', target))
                      )
                    }
                  />
                ) : (
                  <SyncButton
                    label={
                      <>
                        <Upload size={10} /> publish
                      </>
                    }
                    title="push -u origin <branch>"
                    disabled={busy || !!status?.detached}
                    onClick={() =>
                      void run(async () =>
                        handleSyncResult(
                          'Publish',
                          await window.gris.invoke('git:push', { ...target, setUpstream: true })
                        )
                      )
                    }
                  />
                )}
              </div>
            )}
          </div>

          {notice && (
            <div
              className={cn(
                'mb-2 flex items-start gap-1.5 rounded px-2 py-1 text-[11px]',
                notice.kind === 'error' ? 'bg-destructive/10 text-destructive' : 'bg-accent/50'
              )}
            >
              <span className="min-w-0 flex-1" title={notice.detail}>
                {notice.text}{' '}
                {notice.kind === 'error' && (
                  <button
                    className="underline hover:no-underline"
                    onClick={() => void openTerminalHere()}
                  >
                    open terminal
                  </button>
                )}
              </span>
              <button className="shrink-0 px-1" onClick={() => setNotice(null)}>
                ×
              </button>
            </div>
          )}

          {section === 'changes' && (
            <ChangesBody
              status={status}
              message={message}
              amend={amend}
              busy={busy}
              generating={generating}
              canCommit={canCommit}
              onMessage={setMessage}
              onAmend={setAmend}
              onGenerate={() => void generateMessage()}
              onStage={(paths) =>
                void run(() => window.gris.invoke('git:stage', { ...target, paths }))
              }
              onUnstage={(paths) =>
                void run(() => window.gris.invoke('git:unstage', { ...target, paths }))
              }
              onDiscard={(paths, verb) => {
                const what = paths.length === 1 ? paths[0] : `${paths.length} files`
                if (!window.confirm(`${verb} ${what}? This cannot be undone.`)) return
                void run(() => window.gris.invoke('git:discard', { ...target, paths }))
              }}
              onCommit={() =>
                void run(async () => {
                  const { sha } = await window.gris.invoke('git:commit', {
                    ...target,
                    message,
                    amend
                  })
                  setMessage('')
                  setAmend(false)
                  setNotice({ kind: 'ok', text: `Committed ${sha.slice(0, 7)}` })
                })
              }
              onSelect={showFile}
            />
          )}
          {section === 'branches' && (
            <BranchesBody
              branches={branches}
              busy={busy}
              newBranch={newBranch}
              onNewBranch={setNewBranch}
              onCreate={(name) =>
                void run(async () => {
                  await window.gris.invoke('git:createBranch', { ...target, name, checkout: true })
                  setNewBranch(null)
                  setNotice({ kind: 'ok', text: `Created and switched to '${name}'` })
                })
              }
              onCheckout={(ref) =>
                void run(() => window.gris.invoke('git:checkout', { ...target, ref }))
              }
            />
          )}
          {section === 'commits' && (
            <HistoryBody
              commits={commits}
              exhausted={logExhausted}
              detail={commitDetail}
              onSelectCommit={(sha) => void selectCommit(sha)}
              onSelectFile={showCommitFile}
              onLoadMore={() => void loadLog(false)}
            />
          )}
        </div>
      )}
    </div>
  )
}

function SyncButton({
  label,
  title,
  disabled,
  onClick
}: {
  label: React.ReactNode
  title: string
  disabled: boolean
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void
}): React.JSX.Element {
  return (
    <button
      className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded border border-border px-1.5 py-0.5 text-[10px] hover:bg-accent disabled:opacity-40"
      title={title}
      disabled={disabled}
      onClick={onClick}
    >
      {label}
    </button>
  )
}

interface RowAction {
  label: string
  title: string
  danger?: boolean
  onClick: () => void
}

function FileRow({
  path,
  mark,
  markClass,
  actions,
  onSelect
}: {
  path: string
  mark: string
  markClass: string
  actions: RowAction[]
  onSelect: () => void
}): React.JSX.Element {
  // git status collapses an all-untracked directory into one "dir/" entry —
  // render it as a folder (no diff to open; actions apply to its contents)
  const isDir = path.endsWith('/')
  // VS Code-style row: basename · dimmed parent dir · status letter on the right
  const segments = (isDir ? path.slice(0, -1) : path).split('/')
  const name = segments[segments.length - 1] + (isDir ? '/' : '')
  const dir = segments.slice(0, -1).join('/')
  return (
    <li className="group flex items-center">
      <button
        className={cn(
          'flex min-w-0 flex-1 items-baseline gap-1.5 rounded px-2 py-1 text-left font-mono text-xs',
          !isDir && 'hover:bg-accent'
        )}
        title={
          isDir
            ? `${path}\nfolder — every file inside is untracked; stage/delete apply to all of them`
            : path
        }
        disabled={isDir}
        onClick={onSelect}
      >
        <span className="shrink-0 truncate">{name}</span>
        {dir && (
          <span className="min-w-0 truncate text-[10px] text-muted-foreground/70">{dir}</span>
        )}
        {isDir && <Chip>folder</Chip>}
      </button>
      {actions.map((a) => (
        <button
          key={a.label}
          className={cn(
            'shrink-0 rounded px-1.5 py-0.5 text-xs opacity-0 hover:bg-accent group-hover:opacity-100 group-focus-within:opacity-100',
            a.danger
              ? 'text-muted-foreground hover:text-destructive'
              : 'text-muted-foreground hover:text-foreground'
          )}
          title={a.title}
          onClick={a.onClick}
        >
          {a.label}
        </button>
      ))}
      <span className={cn('mr-1 w-3 shrink-0 text-center font-mono text-xs', markClass)}>
        {mark}
      </span>
    </li>
  )
}

function ChangesBody({
  status,
  message,
  amend,
  busy,
  generating,
  canCommit,
  onMessage,
  onAmend,
  onGenerate,
  onStage,
  onUnstage,
  onDiscard,
  onCommit,
  onSelect
}: {
  status: RepoGitStatus | null
  message: string
  amend: boolean
  busy: boolean
  generating: boolean
  canCommit: boolean
  onMessage: (v: string) => void
  onAmend: (v: boolean) => void
  onGenerate: () => void
  onStage: (paths: string[]) => void
  onUnstage: (paths: string[]) => void
  /** verb is the confirmation wording: 'Discard changes to' / 'Delete' */
  onDiscard: (paths: string[], verb: string) => void
  onCommit: () => void
  onSelect: (path: string, staged: boolean) => void
}): React.JSX.Element {
  if (!status) return <p className="p-2 text-xs text-muted-foreground">Reading status…</p>
  const clean = !status.dirty
  return (
    <div>
      <textarea
        className="mb-1.5 w-full resize-none rounded-md border border-input bg-background/60 px-2 py-1.5 font-mono text-xs"
        rows={2}
        placeholder={amend ? 'New message for amended commit' : 'Message'}
        value={message}
        onChange={(e) => onMessage(e.target.value)}
      />
      <div className="mb-2 flex items-center gap-2">
        <button
          className="rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
          disabled={busy || !canCommit}
          title={
            status.staged.length === 0 && !amend
              ? 'nothing staged to commit'
              : message.trim() === ''
                ? 'write a commit message'
                : amend
                  ? 'git commit --amend'
                  : 'git commit'
          }
          onClick={onCommit}
        >
          {amend ? 'Amend' : 'Commit'}
          {status.staged.length > 0 ? ` (${status.staged.length})` : ''}
        </button>
        <label className="flex items-center gap-1 text-[11px] text-muted-foreground">
          <input type="checkbox" checked={amend} onChange={(e) => onAmend(e.target.checked)} />
          amend
        </label>
        <span className="ml-auto flex items-center gap-1.5">
          {!clean && (
            <button
              className="flex items-center gap-1 rounded border border-border px-2 py-0.5 text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
              disabled={generating}
              title="draft a commit message from the staged changes (all pending changes if nothing is staged) — uses the claude CLI"
              onClick={onGenerate}
            >
              {generating ? (
                <>
                  <Loader2 size={10} className="animate-spin" /> generating…
                </>
              ) : (
                <>
                  <Sparkles size={10} /> generate
                </>
              )}
            </button>
          )}
          {(status.unstaged.length > 0 || status.untracked.length > 0) && (
            <button
              className="rounded border border-border px-2 py-0.5 text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground"
              onClick={() => onStage([...status.unstaged, ...status.untracked])}
            >
              + stage all
            </button>
          )}
        </span>
      </div>

      {status.conflicted.length > 0 && (
        <p className="mb-2 rounded bg-destructive/10 px-2 py-1 text-[11px] text-destructive">
          {status.conflicted.length} conflicted file(s) — resolve before committing.
        </p>
      )}
      {clean && <p className="px-2 py-1 text-xs text-muted-foreground">Working tree clean.</p>}

      {status.staged.length > 0 && (
        <FileGroup
          title="Staged"
          count={status.staged.length}
          actions={[{ label: 'unstage all', onClick: () => onUnstage(status.staged) }]}
        >
          {status.staged.map((path) => (
            <FileRow
              key={path}
              path={path}
              mark="S"
              markClass="text-emerald-500"
              actions={[
                { label: '−', title: 'unstage', onClick: () => onUnstage([path]) },
                {
                  label: '↩',
                  title: 'discard — restore this file to HEAD (cannot be undone)',
                  danger: true,
                  onClick: () => onDiscard([path], 'Discard changes to')
                }
              ]}
              onSelect={() => onSelect(path, true)}
            />
          ))}
        </FileGroup>
      )}

      {status.unstaged.length > 0 && (
        <FileGroup
          title="Changes"
          count={status.unstaged.length}
          actions={[
            { label: 'stage all', onClick: () => onStage(status.unstaged) },
            {
              label: 'discard all',
              danger: true,
              onClick: () => onDiscard(status.unstaged, 'Discard changes to')
            }
          ]}
        >
          {status.unstaged.map((path) => (
            <FileRow
              key={path}
              path={path}
              mark={status.conflicted.includes(path) ? '!' : 'M'}
              markClass={status.conflicted.includes(path) ? 'text-destructive' : 'text-amber-500'}
              actions={[
                { label: '+', title: 'stage', onClick: () => onStage([path]) },
                {
                  label: '↩',
                  title: 'discard — restore this file to HEAD (cannot be undone)',
                  danger: true,
                  onClick: () => onDiscard([path], 'Discard changes to')
                }
              ]}
              onSelect={() => onSelect(path, false)}
            />
          ))}
        </FileGroup>
      )}

      {status.untracked.length > 0 && (
        <FileGroup
          title="Untracked files"
          count={status.untracked.length}
          actions={[
            { label: 'stage all', onClick: () => onStage(status.untracked) },
            {
              label: 'delete all',
              danger: true,
              onClick: () => onDiscard(status.untracked, 'Delete')
            }
          ]}
        >
          {status.untracked.map((path) => (
            <FileRow
              key={path}
              path={path}
              mark="U"
              markClass="text-emerald-500"
              actions={[
                { label: '+', title: 'stage', onClick: () => onStage([path]) },
                {
                  label: '↩',
                  title: 'delete this untracked file (cannot be undone)',
                  danger: true,
                  onClick: () => onDiscard([path], 'Delete')
                }
              ]}
              onSelect={() => onSelect(path, false)}
            />
          ))}
        </FileGroup>
      )}
    </div>
  )
}

function FileGroup({
  title,
  count,
  actions,
  children
}: {
  title: string
  count: number
  actions: Array<{ label: string; danger?: boolean; onClick: () => void }>
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="mb-2">
      <h3 className="mb-0.5 flex items-center gap-2 px-2 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
        {title} <span className="font-normal">{count}</span>
        <span className="ml-auto flex items-center gap-2">
          {actions.map((a) => (
            <button
              key={a.label}
              className={cn(
                'font-normal normal-case',
                a.danger ? 'hover:text-destructive' : 'hover:text-foreground'
              )}
              onClick={a.onClick}
            >
              {a.label}
            </button>
          ))}
        </span>
      </h3>
      <ul>{children}</ul>
    </div>
  )
}

function BranchesBody({
  branches,
  busy,
  newBranch,
  onNewBranch,
  onCreate,
  onCheckout
}: {
  branches: GitBranchEntry[] | null
  busy: boolean
  newBranch: string | null
  onNewBranch: (v: string | null) => void
  onCreate: (name: string) => void
  onCheckout: (ref: string) => void
}): React.JSX.Element {
  if (!branches) return <p className="p-2 text-xs text-muted-foreground">Listing branches…</p>
  return (
    <div>
      {newBranch === null ? (
        <button
          className="mb-1.5 w-full rounded-md border border-dashed border-border px-2 py-1 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
          onClick={() => onNewBranch('')}
        >
          + new branch from HEAD
        </button>
      ) : (
        <input
          autoFocus
          className="mb-1.5 w-full rounded-md border border-input bg-background/60 px-2 py-1 font-mono text-xs"
          placeholder="branch name (Enter to create + switch)"
          value={newBranch}
          onChange={(e) => onNewBranch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && newBranch.trim() !== '') onCreate(newBranch.trim())
            if (e.key === 'Escape') onNewBranch(null)
          }}
          onBlur={() => onNewBranch(null)}
        />
      )}
      <ul>
        {branches.map((b) => {
          const elsewhere = !!b.checkedOutAt && !b.isHead
          return (
            <li key={b.name} className="group flex items-center">
              <span
                className={cn(
                  'min-w-0 flex-1 truncate rounded px-2 py-1 font-mono text-xs',
                  b.isHead && 'font-semibold'
                )}
                title={`${b.name} @ ${b.sha}${b.upstream ? ` → ${b.upstream}` : ''}`}
              >
                {b.isHead && <span className="mr-1 text-emerald-500">●</span>}
                {b.name}
                {(b.ahead || b.behind) && (
                  <span
                    className="ml-1.5 inline-flex items-center align-[-1px] text-[10px] text-muted-foreground"
                    title={`${b.ahead ?? 0} ahead · ${b.behind ?? 0} behind`}
                  >
                    <ArrowUp size={9} />
                    {b.ahead ?? 0}
                    <ArrowDown size={9} className="ml-1" />
                    {b.behind ?? 0}
                  </span>
                )}
                {elsewhere && (
                  <span
                    className="ml-1.5 text-[10px] text-muted-foreground"
                    title={`checked out at ${b.checkedOutAt}`}
                  >
                    ⌥ worktree
                  </span>
                )}
              </span>
              {!b.isHead && (
                <button
                  className="shrink-0 rounded px-1.5 py-0.5 text-[10px] text-muted-foreground opacity-0 hover:bg-accent hover:text-foreground group-hover:opacity-100 group-focus-within:opacity-100 disabled:opacity-30"
                  disabled={busy || elsewhere}
                  title={
                    elsewhere
                      ? `already checked out at ${b.checkedOutAt} — git allows one checkout per branch`
                      : `switch to ${b.name}`
                  }
                  onClick={() => onCheckout(b.name)}
                >
                  switch
                </button>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function HistoryBody({
  commits,
  exhausted,
  detail,
  onSelectCommit,
  onSelectFile,
  onLoadMore
}: {
  commits: GitCommitEntry[] | null
  exhausted: boolean
  detail: { sha: string; files: DiffFileEntry[] } | null
  onSelectCommit: (sha: string) => void
  onSelectFile: (sha: string, path: string) => void
  onLoadMore: () => void
}): React.JSX.Element {
  if (commits === null) {
    return <p className="p-2 text-xs text-muted-foreground">Loading history…</p>
  }
  if (commits.length === 0) {
    return <p className="p-2 text-xs text-muted-foreground">No commits yet.</p>
  }
  return (
    <div>
      <ul>
        {commits.map((c) => (
          <li key={c.sha}>
            <button
              className={cn(
                'w-full rounded px-2 py-1 text-left hover:bg-accent',
                detail?.sha === c.sha && 'bg-accent'
              )}
              onClick={() => onSelectCommit(c.sha)}
            >
              <span className="block truncate text-xs" title={c.subject}>
                {c.subject}
              </span>
              <span className="block font-mono text-[10px] text-muted-foreground">
                {c.shortSha} · {c.author} · {c.date.slice(0, 10)}
                {c.parents.length > 1 && ' · merge'}
              </span>
            </button>
            {detail?.sha === c.sha && (
              <ul className="mb-1 ml-3 border-l border-border pl-1">
                {detail.files.length === 0 && (
                  <li className="px-2 py-1 text-[11px] text-muted-foreground">no file changes</li>
                )}
                {detail.files.map((f) => {
                  const segments = f.path.split('/')
                  const name = segments[segments.length - 1]
                  const dir = segments.slice(0, -1).join('/')
                  return (
                    <li key={f.path}>
                      <button
                        className="flex w-full min-w-0 items-baseline gap-1.5 rounded px-2 py-0.5 text-left font-mono text-[11px] hover:bg-accent"
                        title={f.path}
                        onClick={() => onSelectFile(c.sha, f.path)}
                      >
                        <span className="shrink-0 truncate">{name}</span>
                        {dir && (
                          <span className="min-w-0 truncate text-[10px] text-muted-foreground/70">
                            {dir}
                          </span>
                        )}
                        <span className="ml-auto shrink-0 text-muted-foreground">
                          +{f.additions} −{f.deletions}
                        </span>
                        <span
                          className={cn(
                            'inline-block w-3 shrink-0 text-center',
                            f.status === 'added'
                              ? 'text-emerald-500'
                              : f.status === 'deleted'
                                ? 'text-destructive'
                                : 'text-amber-500'
                          )}
                        >
                          {f.status[0].toUpperCase()}
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </li>
        ))}
      </ul>
      {!exhausted && (
        <button
          className="mt-1 w-full rounded-md border border-border px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
          onClick={onLoadMore}
        >
          Load more
        </button>
      )}
    </div>
  )
}
