import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react'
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
import { cn } from '@/lib/utils'
import { repoColor } from '@/lib/repoHue'
import { openTerminalTab } from '../uiStore'

const MonacoDiff = lazy(() => import('@/components/MonacoDiff'))

const LOG_PAGE = 30
const POLL_MS = 4000

type Section = 'changes' | 'branches' | 'history'

interface Checkout {
  repoId: string
  repoName: string
  worktreeId?: string
  taskId?: string
  label: string
}

interface SelectedDiff {
  key: string
  path: string
  before: string
  after: string
  binary: boolean
}

/** friendly guidance per classified sync error — the raw stderr stays in the tooltip */
const SYNC_GUIDANCE: Record<Extract<SyncResult, { ok: false }>['code'], string> = {
  NO_UPSTREAM: 'No upstream branch — use "Publish branch" to push and set one.',
  NEEDS_MERGE: 'Branches diverged — a fast-forward pull is not possible. Reconcile in a terminal.',
  REJECTED_NON_FF: 'Push rejected — the remote has commits you do not have. Pull first.',
  CONFLICTS: 'There are conflicts — resolve them in a terminal, then continue here.',
  AUTH: 'Authentication failed — check your credentials for this remote.',
  OTHER: 'Git reported an error.'
}

/**
 * The interactive source-control panel: one per workspace, always scoped to
 * exactly ONE selected checkout (a repo's primary checkout or a task
 * worktree) — operations are never aggregated across repos.
 */
export function GitView({
  workspace,
  state,
  initialTarget
}: {
  workspace: WorkspaceRoot
  state: AppState
  initialTarget?: { repoId: string; worktreeId?: string }
}): React.JSX.Element {
  const checkouts = useMemo<Checkout[]>(() => {
    const list: Checkout[] = []
    for (const repo of workspace.repos) {
      list.push({ repoId: repo.id, repoName: repo.name, label: repo.name })
      for (const task of workspace.tasks) {
        if (task.status !== 'active') continue
        for (const wt of task.worktrees) {
          if (wt.repoId !== repo.id || wt.setupState !== 'ready') continue
          list.push({
            repoId: repo.id,
            repoName: repo.name,
            worktreeId: wt.id,
            taskId: task.id,
            label: wt.branch
          })
        }
      }
    }
    return list
  }, [workspace])

  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  useEffect(() => {
    if (initialTarget) {
      setSelectedKey(`${initialTarget.repoId}:${initialTarget.worktreeId ?? ''}`)
    }
  }, [initialTarget])

  const checkout =
    checkouts.find((c) => `${c.repoId}:${c.worktreeId ?? ''}` === selectedKey) ?? checkouts[0]
  const target: GitTarget | null = checkout
    ? { workspaceId: workspace.id, repoId: checkout.repoId, worktreeId: checkout.worktreeId }
    : null
  const targetKey = checkout ? `${checkout.repoId}:${checkout.worktreeId ?? ''}` : ''

  const [section, setSection] = useState<Section>('changes')
  const [status, setStatus] = useState<RepoGitStatus | null>(null)
  const [remote, setRemote] = useState<string | null>(null)
  const [branches, setBranches] = useState<GitBranchEntry[] | null>(null)
  const [commits, setCommits] = useState<GitCommitEntry[]>([])
  const [logExhausted, setLogExhausted] = useState(false)
  const [commitDetail, setCommitDetail] = useState<{ sha: string; files: DiffFileEntry[] } | null>(
    null
  )
  const [selected, setSelected] = useState<SelectedDiff | null>(null)
  const [message, setMessage] = useState('')
  const [amend, setAmend] = useState(false)
  const [newBranch, setNewBranch] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string; detail?: string } | null>(null)

  const refreshStatus = useCallback(async (): Promise<void> => {
    if (!target) return
    try {
      const res = await window.gris.invoke('git:status', target)
      setStatus(res.status)
      setRemote(res.remote)
    } catch (e) {
      setNotice({ kind: 'error', text: e instanceof Error ? e.message : String(e) })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey, workspace.id])

  const refreshBranches = useCallback(async (): Promise<void> => {
    if (!target) return
    setBranches((await window.gris.invoke('git:branches', target)).branches)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey, workspace.id])

  const loadLog = useCallback(
    async (reset: boolean): Promise<void> => {
      if (!target) return
      const skip = reset ? 0 : commits.length
      const res = await window.gris.invoke('git:log', { ...target, limit: LOG_PAGE, skip })
      setCommits((prev) => (reset ? res.commits : [...prev, ...res.commits]))
      setLogExhausted(res.commits.length < LOG_PAGE)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [targetKey, workspace.id, commits.length]
  )

  // reset panel state when the checkout changes
  useEffect(() => {
    setStatus(null)
    setBranches(null)
    setCommits([])
    setCommitDetail(null)
    setSelected(null)
    setNotice(null)
    setAmend(false)
    void refreshStatus()
  }, [targetKey, refreshStatus])

  // freshness: light status poll while visible + refetch on window focus
  useEffect(() => {
    const tick = (): void => {
      if (document.visibilityState === 'visible') void refreshStatus()
    }
    const interval = setInterval(tick, POLL_MS)
    window.addEventListener('focus', tick)
    return () => {
      clearInterval(interval)
      window.removeEventListener('focus', tick)
    }
  }, [refreshStatus])

  useEffect(() => {
    if (section === 'branches' && branches === null) void refreshBranches()
    if (section === 'history' && commits.length === 0 && !logExhausted) void loadLog(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section, targetKey])

  /** run a mutating op: busy state, error surfacing, then refresh everything live */
  async function run(fn: () => Promise<void>): Promise<void> {
    setBusy(true)
    setNotice(null)
    try {
      await fn()
    } catch (e) {
      setNotice({ kind: 'error', text: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(false)
      void refreshStatus()
      if (section === 'branches' || branches !== null) void refreshBranches()
      if (section === 'history') void loadLog(true)
    }
  }

  function handleSyncResult(verb: string, result: SyncResult): void {
    if (result.ok) {
      setNotice({ kind: 'ok', text: `${verb} ok${result.output ? ` — ${result.output.split('\n')[0]}` : ''}` })
    } else {
      setNotice({ kind: 'error', text: SYNC_GUIDANCE[result.code], detail: result.message })
    }
  }

  async function openTerminalHere(): Promise<void> {
    if (!checkout) return
    const session = await window.gris.invoke('pty:openScoped', {
      workspaceId: workspace.id,
      repoId: checkout.repoId,
      taskId: checkout.taskId
    })
    openTerminalTab(workspace.id, { ...session, repoName: checkout.repoName })
  }

  async function selectWorkingFile(path: string, staged: boolean): Promise<void> {
    if (!target) return
    const versions = await window.gris.invoke('git:fileDiff', { ...target, path, staged })
    setSelected({ key: `${staged ? 's' : 'w'}:${path}`, path, ...versions })
  }

  async function selectCommitFile(sha: string, path: string): Promise<void> {
    if (!target) return
    const versions = await window.gris.invoke('git:commitFile', { ...target, sha, path })
    setSelected({ key: `c:${sha}:${path}`, path, ...versions })
  }

  async function selectCommit(sha: string): Promise<void> {
    if (!target) return
    if (commitDetail?.sha === sha) {
      setCommitDetail(null)
      return
    }
    const res = await window.gris.invoke('git:commitFiles', { ...target, sha })
    setCommitDetail({ sha, files: res.files })
  }

  const dirtyDot = (repoId: string, worktreeId?: string): boolean =>
    worktreeId ? !!state.worktreeGitStatus[worktreeId]?.dirty : !!state.gitStatus[repoId]?.dirty

  if (!checkout || !target) {
    return (
      <p className="p-6 text-sm text-muted-foreground">
        Register a repository in this workspace to use source control.
      </p>
    )
  }

  const canCommit = !!status && (status.staged.length > 0 || amend) && message.trim() !== ''

  return (
    <div className="flex h-full flex-col">
      {/* header: scope + sync controls */}
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-4">
        <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: repoColor(checkout.repoName) }} />
        <h2 className="text-sm font-semibold">{checkout.repoName}</h2>
        {status && (
          <span className="font-mono text-xs text-muted-foreground">
            {status.detached ? `detached @ ${status.headSha.slice(0, 7)}` : status.branch}
          </span>
        )}
        {status?.conflicted.length ? (
          <span className="rounded bg-destructive/15 px-1.5 py-0.5 text-[10px] font-medium text-destructive">
            {status.conflicted.length} conflict(s)
          </span>
        ) : null}
        <div className="ml-auto flex items-center gap-1.5">
          {remote === null ? (
            <span className="text-xs text-muted-foreground">no remote configured</span>
          ) : (
            <>
              {status?.hasUpstream && (
                <span
                  className="font-mono text-[11px] text-muted-foreground"
                  title={`upstream: ${status.upstream}`}
                >
                  ↑{status.ahead} ↓{status.behind}
                </span>
              )}
              <button
                className="rounded-md border border-border px-2.5 py-1 text-xs hover:bg-accent disabled:opacity-50"
                disabled={busy}
                onClick={() =>
                  void run(async () =>
                    handleSyncResult('Fetch', await window.gris.invoke('git:fetch', target))
                  )
                }
              >
                Fetch
              </button>
              <button
                className="rounded-md border border-border px-2.5 py-1 text-xs hover:bg-accent disabled:opacity-50"
                disabled={busy || !status?.hasUpstream}
                title={status?.hasUpstream ? 'git pull --ff-only' : 'no upstream to pull from'}
                onClick={() =>
                  void run(async () =>
                    handleSyncResult('Pull', await window.gris.invoke('git:pull', target))
                  )
                }
              >
                Pull
              </button>
              {status?.hasUpstream ? (
                <button
                  className="rounded-md border border-border px-2.5 py-1 text-xs hover:bg-accent disabled:opacity-50"
                  disabled={busy || status.detached}
                  title={status.detached ? 'cannot push a detached HEAD' : 'git push'}
                  onClick={() =>
                    void run(async () =>
                      handleSyncResult('Push', await window.gris.invoke('git:push', target))
                    )
                  }
                >
                  Push{status.ahead > 0 ? ` (${status.ahead})` : ''}
                </button>
              ) : (
                <button
                  className="rounded-md border border-border px-2.5 py-1 text-xs hover:bg-accent disabled:opacity-50"
                  disabled={busy || !!status?.detached}
                  title="push -u origin <branch>"
                  onClick={() =>
                    void run(async () =>
                      handleSyncResult(
                        'Publish',
                        await window.gris.invoke('git:push', { ...target, setUpstream: true })
                      )
                    )
                  }
                >
                  Publish branch
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {notice && (
        <div
          className={cn(
            'flex shrink-0 items-center gap-2 border-b border-border px-4 py-1.5 text-xs',
            notice.kind === 'error' ? 'bg-destructive/10 text-destructive' : 'bg-accent/50'
          )}
        >
          <span title={notice.detail}>{notice.text}</span>
          {notice.kind === 'error' && (
            <button className="underline hover:no-underline" onClick={() => void openTerminalHere()}>
              open terminal here
            </button>
          )}
          <button className="ml-auto px-1" onClick={() => setNotice(null)}>
            ×
          </button>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {/* checkout rail: repos → primary checkout + ready task worktrees */}
        <aside className="w-52 shrink-0 overflow-y-auto border-r border-border p-2">
          {workspace.repos.map((repo) => (
            <div key={repo.id} className="mb-2">
              {checkouts
                .filter((c) => c.repoId === repo.id)
                .map((c) => {
                  const key = `${c.repoId}:${c.worktreeId ?? ''}`
                  const isSelected = key === targetKey
                  return (
                    <button
                      key={key}
                      className={cn(
                        'flex w-full items-center gap-1.5 truncate rounded px-2 py-1 text-left text-xs hover:bg-accent',
                        c.worktreeId && 'pl-5 font-mono text-[11px]',
                        isSelected && 'bg-accent'
                      )}
                      title={c.worktreeId ? `task worktree · ${c.label}` : 'primary checkout'}
                      onClick={() => setSelectedKey(key)}
                    >
                      {!c.worktreeId && (
                        <span
                          className="h-1.5 w-1.5 shrink-0 rounded-full"
                          style={{ background: repoColor(c.repoName) }}
                        />
                      )}
                      <span className="truncate">{c.label}</span>
                      {dirtyDot(c.repoId, c.worktreeId) && (
                        <span className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" title="dirty" />
                      )}
                    </button>
                  )
                })}
            </div>
          ))}
        </aside>

        {/* section column */}
        <aside className="flex w-80 shrink-0 flex-col border-r border-border">
          <div className="flex shrink-0 gap-1 border-b border-border p-2">
            {(['changes', 'branches', 'history'] as const).map((s) => (
              <button
                key={s}
                className={cn(
                  'rounded px-2 py-1 text-xs capitalize',
                  section === s ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground'
                )}
                onClick={() => setSection(s)}
              >
                {s}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {section === 'changes' && (
              <ChangesSection
                status={status}
                message={message}
                amend={amend}
                busy={busy}
                canCommit={canCommit}
                selectedKey={selected?.key}
                onMessage={setMessage}
                onAmend={setAmend}
                onStage={(paths) =>
                  void run(() => window.gris.invoke('git:stage', { ...target, paths }))
                }
                onUnstage={(paths) =>
                  void run(() => window.gris.invoke('git:unstage', { ...target, paths }))
                }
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
                onSelect={(path, staged) => void selectWorkingFile(path, staged)}
              />
            )}
            {section === 'branches' && (
              <BranchesSection
                branches={branches}
                busy={busy}
                newBranch={newBranch}
                onNewBranch={setNewBranch}
                onCreate={(name) =>
                  void run(async () => {
                    await window.gris.invoke('git:createBranch', {
                      ...target,
                      name,
                      checkout: true
                    })
                    setNewBranch(null)
                    setNotice({ kind: 'ok', text: `Created and switched to '${name}'` })
                  })
                }
                onCheckout={(ref) =>
                  void run(() => window.gris.invoke('git:checkout', { ...target, ref }))
                }
              />
            )}
            {section === 'history' && (
              <HistorySection
                commits={commits}
                exhausted={logExhausted}
                detail={commitDetail}
                selectedKey={selected?.key}
                onSelectCommit={(sha) => void selectCommit(sha)}
                onSelectFile={(sha, path) => void selectCommitFile(sha, path)}
                onLoadMore={() => void loadLog(false)}
              />
            )}
          </div>
        </aside>

        {/* diff pane */}
        <main className="min-w-0 flex-1">
          {selected ? (
            selected.binary ? (
              <p className="p-6 text-sm text-muted-foreground">Binary file — no text diff.</p>
            ) : (
              <Suspense
                fallback={<p className="p-6 text-sm text-muted-foreground">Loading diff editor…</p>}
              >
                <MonacoDiff path={selected.path} before={selected.before} after={selected.after} />
              </Suspense>
            )
          ) : (
            <p className="p-6 text-sm text-muted-foreground">Select a file to see its diff.</p>
          )}
        </main>
      </div>
    </div>
  )
}

function FileRow({
  path,
  mark,
  markClass,
  selected,
  action,
  actionTitle,
  onSelect,
  onAction
}: {
  path: string
  mark: string
  markClass: string
  selected: boolean
  action: string
  actionTitle: string
  onSelect: () => void
  onAction: () => void
}): React.JSX.Element {
  return (
    <li className="group flex items-center">
      <button
        className={cn(
          'min-w-0 flex-1 truncate rounded px-2 py-1 text-left font-mono text-xs hover:bg-accent',
          selected && 'bg-accent'
        )}
        title={path}
        onClick={onSelect}
      >
        <span className={cn('mr-1.5 inline-block w-3 text-center', markClass)}>{mark}</span>
        {path}
      </button>
      <button
        className="shrink-0 rounded px-1.5 py-0.5 text-xs text-muted-foreground opacity-0 hover:bg-accent hover:text-foreground group-hover:opacity-100"
        title={actionTitle}
        onClick={onAction}
      >
        {action}
      </button>
    </li>
  )
}

function ChangesSection({
  status,
  message,
  amend,
  busy,
  canCommit,
  selectedKey,
  onMessage,
  onAmend,
  onStage,
  onUnstage,
  onCommit,
  onSelect
}: {
  status: RepoGitStatus | null
  message: string
  amend: boolean
  busy: boolean
  canCommit: boolean
  selectedKey?: string
  onMessage: (v: string) => void
  onAmend: (v: boolean) => void
  onStage: (paths: string[]) => void
  onUnstage: (paths: string[]) => void
  onCommit: () => void
  onSelect: (path: string, staged: boolean) => void
}): React.JSX.Element {
  if (!status) return <p className="p-2 text-xs text-muted-foreground">Reading status…</p>
  const clean = !status.dirty
  return (
    <div>
      <textarea
        className="mb-1.5 w-full resize-none rounded-md border border-input bg-background/60 px-2 py-1.5 font-mono text-xs"
        rows={3}
        placeholder={amend ? 'New message for amended commit' : 'Commit message'}
        value={message}
        onChange={(e) => onMessage(e.target.value)}
      />
      <div className="mb-3 flex items-center gap-2">
        <button
          className="rounded-md bg-primary px-3 py-1 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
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
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <input type="checkbox" checked={amend} onChange={(e) => onAmend(e.target.checked)} />
          amend
        </label>
        {status.detached && (
          <span className="text-[10px] text-amber-500" title="commits here belong to no branch">
            detached HEAD
          </span>
        )}
      </div>

      {clean && <p className="p-2 text-xs text-muted-foreground">Working tree clean.</p>}

      {status.staged.length > 0 && (
        <FileGroup
          title="Staged"
          count={status.staged.length}
          actionLabel="unstage all"
          onGroupAction={() => onUnstage(status.staged)}
        >
          {status.staged.map((path) => (
            <FileRow
              key={path}
              path={path}
              mark="S"
              markClass="text-emerald-500"
              selected={selectedKey === `s:${path}`}
              action="−"
              actionTitle="unstage"
              onSelect={() => onSelect(path, true)}
              onAction={() => onUnstage([path])}
            />
          ))}
        </FileGroup>
      )}

      {status.unstaged.length > 0 && (
        <FileGroup
          title="Changes"
          count={status.unstaged.length}
          actionLabel="stage all"
          onGroupAction={() => onStage(status.unstaged)}
        >
          {status.unstaged.map((path) => (
            <FileRow
              key={path}
              path={path}
              mark={status.conflicted.includes(path) ? '!' : 'M'}
              markClass={status.conflicted.includes(path) ? 'text-destructive' : 'text-amber-500'}
              selected={selectedKey === `w:${path}`}
              action="+"
              actionTitle="stage"
              onSelect={() => onSelect(path, false)}
              onAction={() => onStage([path])}
            />
          ))}
        </FileGroup>
      )}

      {status.untracked.length > 0 && (
        <FileGroup
          title="Untracked"
          count={status.untracked.length}
          actionLabel="stage all"
          onGroupAction={() => onStage(status.untracked)}
        >
          {status.untracked.map((path) => (
            <FileRow
              key={path}
              path={path}
              mark="U"
              markClass="text-emerald-500"
              selected={selectedKey === `w:${path}`}
              action="+"
              actionTitle="stage"
              onSelect={() => onSelect(path, false)}
              onAction={() => onStage([path])}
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
  actionLabel,
  onGroupAction,
  children
}: {
  title: string
  count: number
  actionLabel: string
  onGroupAction: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="mb-3">
      <h3 className="mb-1 flex items-center gap-2 px-2 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
        {title} <span className="font-normal">{count}</span>
        <button className="ml-auto font-normal normal-case hover:text-foreground" onClick={onGroupAction}>
          {actionLabel}
        </button>
      </h3>
      <ul>{children}</ul>
    </div>
  )
}

function BranchesSection({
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
          className="mb-2 w-full rounded-md border border-dashed border-border px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
          onClick={() => onNewBranch('')}
        >
          + new branch from HEAD
        </button>
      ) : (
        <input
          autoFocus
          className="mb-2 w-full rounded-md border border-input bg-background/60 px-2 py-1 font-mono text-xs"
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
                  <span className="ml-1.5 text-[10px] text-muted-foreground">
                    ↑{b.ahead ?? 0} ↓{b.behind ?? 0}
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
                  className="shrink-0 rounded px-1.5 py-0.5 text-[10px] text-muted-foreground opacity-0 hover:bg-accent hover:text-foreground group-hover:opacity-100 disabled:opacity-30"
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

function HistorySection({
  commits,
  exhausted,
  detail,
  selectedKey,
  onSelectCommit,
  onSelectFile,
  onLoadMore
}: {
  commits: GitCommitEntry[]
  exhausted: boolean
  detail: { sha: string; files: DiffFileEntry[] } | null
  selectedKey?: string
  onSelectCommit: (sha: string) => void
  onSelectFile: (sha: string, path: string) => void
  onLoadMore: () => void
}): React.JSX.Element {
  if (commits.length === 0) {
    return (
      <p className="p-2 text-xs text-muted-foreground">
        {exhausted ? 'No commits yet.' : 'Loading history…'}
      </p>
    )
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
                {detail.files.map((f) => (
                  <li key={f.path}>
                    <button
                      className={cn(
                        'w-full truncate rounded px-2 py-0.5 text-left font-mono text-[11px] hover:bg-accent',
                        selectedKey === `c:${c.sha}:${f.path}` && 'bg-accent'
                      )}
                      title={f.path}
                      onClick={() => onSelectFile(c.sha, f.path)}
                    >
                      <span
                        className={cn(
                          'mr-1 inline-block w-3 text-center',
                          f.status === 'added'
                            ? 'text-emerald-500'
                            : f.status === 'deleted'
                              ? 'text-destructive'
                              : 'text-amber-500'
                        )}
                      >
                        {f.status[0].toUpperCase()}
                      </span>
                      {f.path}
                      <span className="ml-1 text-muted-foreground">
                        +{f.additions} −{f.deletions}
                      </span>
                    </button>
                  </li>
                ))}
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
