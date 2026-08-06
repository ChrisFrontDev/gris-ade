import { useEffect, useRef, useState } from 'react'
import { FileText, Globe, SquareTerminal } from 'lucide-react'
import { AGENT_CLIS, agentDisplayName, type AgentCli } from '@shared/agentCatalog'
import type { WorkspaceRoot } from '@shared/types'
import { repoColor } from '@/lib/repoHue'
import { useAppState } from '../store'
import { openBrowserTab, openFileTab, openTerminalTab } from '../uiStore'
import { AgentLogo } from './AgentLogo'
import { normalizeUrl } from './BrowserTab'

interface FileHit {
  name: string
  path: string
  relPath: string
}

function looksLikeUrl(q: string): boolean {
  return /^https?:\/\//i.test(q) || /^localhost(:\d+)?/.test(q) || /^[\w-]+(\.[\w-]+)+([/:?#]|$)/.test(q)
}

/**
 * Orca-style "+" launcher: open any file, URL, terminal or agent from one
 * search box. Typing filters workspace files; URLs open browser tabs.
 */
export function CommandMenu({
  workspace,
  taskId,
  onClose
}: {
  workspace: WorkspaceRoot
  /** the selected task context — terminals/agents launch inside it */
  taskId?: string
  onClose: () => void
}): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [files, setFiles] = useState<FileHit[]>([])
  const [openError, setOpenError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const state = useAppState()
  const activeTask = workspace.tasks.find((t) => t.id === taskId && t.status === 'active')
  // "Open in" targets act on the working context: the task root, else the workspace
  const openContext = activeTask
    ? { path: activeTask.effectiveRootPath, label: activeTask.slug }
    : { path: workspace.path, label: workspace.name }
  const agentTargets: Array<{ repoId: string; branch?: string }> =
    activeTask?.worktrees
      .filter((worktree) => worktree.setupState === 'ready')
      .map((worktree) => ({ repoId: worktree.repoId, branch: worktree.branch })) ??
    workspace.repos.map((repo) => ({ repoId: repo.id }))
  const agentScope = activeTask
    ? ({ kind: 'task', taskId: activeTask.id } as const)
    : ({ kind: 'primary' } as const)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  useEffect(() => {
    if (query.length < 2 || looksLikeUrl(query)) {
      setFiles([])
      return
    }
    const t = setTimeout(() => {
      void window.gris
        .invoke('fs:search', { workspaceId: workspace.id, query })
        .then(({ results }) => setFiles(results))
        .catch(() => setFiles([]))
    }, 150)
    return () => clearTimeout(t)
  }, [query, workspace.id])

  async function newTerminal(repoId?: string, repoName?: string): Promise<void> {
    const session = await window.gris.invoke('pty:openScoped', {
      workspaceId: workspace.id,
      repoId,
      taskId
    })
    openTerminalTab(workspace.id, { ...session, repoName }, taskId)
    onClose()
  }

  async function spawnAgent(agent: AgentCli, repoId?: string): Promise<void> {
    const repo = repoId ? workspace.repos.find((candidate) => candidate.id === repoId) : undefined
    const session = await window.gris.invoke('agent:spawn', {
      workspaceId: workspace.id,
      scope: agentScope,
      repoId,
      agent
    })
    openTerminalTab(workspace.id, { ...session, repoName: repo?.name, agent }, activeTask?.id)
    onClose()
  }

  const item =
    'flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] hover:bg-accent'
  const kbd = 'ml-auto font-mono text-[10px] text-muted-foreground/70'
  const section =
    'mx-2.5 mb-0.5 mt-2 text-[9px] font-medium uppercase tracking-wider text-muted-foreground/60 first:mt-0.5'

  return (
    <div className="fixed inset-0 z-50 bg-black/40" onClick={onClose}>
      <div
        className="absolute left-1/2 top-14 w-[440px] -translate-x-1/2 overflow-hidden rounded-xl border border-white/10 bg-panel shadow-2xl ring-1 ring-black/40"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          ref={inputRef}
          className="w-full border-b border-border bg-transparent px-4 py-3 text-sm placeholder:text-muted-foreground/60 focus:outline-none"
          placeholder="Open any file, URL, agent, …"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onClose()
            if (e.key === 'Enter') {
              if (looksLikeUrl(query)) {
                openBrowserTab(workspace.id, normalizeUrl(query))
                onClose()
              } else if (files[0]) {
                openFileTab(workspace.id, files[0].path)
                onClose()
              }
            }
          }}
          spellCheck={false}
        />

        <div className="max-h-[420px] overflow-y-auto p-1.5">
          {looksLikeUrl(query) && (
            <button
              className={item}
              onClick={() => {
                openBrowserTab(workspace.id, normalizeUrl(query))
                onClose()
              }}
            >
              <Globe size={13} className="shrink-0 text-muted-foreground" />
              Open <span className="truncate font-mono text-xs">{normalizeUrl(query)}</span>
              <span className={kbd}>↵</span>
            </button>
          )}

          {files.map((file, i) => (
            <button
              key={file.path}
              className={item}
              onClick={() => {
                openFileTab(workspace.id, file.path)
                onClose()
              }}
            >
              <FileText size={13} className="shrink-0 text-muted-foreground" />
              <span className="shrink-0">{file.name}</span>
              <span className="truncate font-mono text-[11px] text-muted-foreground">
                {file.relPath}
              </span>
              {i === 0 && <span className={kbd}>↵</span>}
            </button>
          ))}

          {query.length < 2 && (
            <>
              <p className={section}>Actions</p>
              <button className={item} onClick={() => void newTerminal()}>
                <SquareTerminal size={13} className="shrink-0 text-muted-foreground" />
                New Terminal
                <span className={kbd}>⌘T</span>
              </button>
              <button
                className={item}
                onClick={() => {
                  openBrowserTab(workspace.id, 'https://www.google.com')
                  onClose()
                }}
              >
                <Globe size={13} className="shrink-0 text-muted-foreground" />
                New Browser Tab
                <span className={kbd}>⌘⇧B</span>
              </button>

              {workspace.repos.length > 0 && <p className={section}>Repo terminals</p>}
              {workspace.repos.map((repo) => (
                <button
                  key={repo.id}
                  className={item}
                  onClick={() => void newTerminal(repo.id, repo.name)}
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ background: repoColor(repo.name) }}
                  />
                  Terminal · {repo.name}
                </button>
              ))}

              {(agentTargets.length > 0 || !activeTask) && <p className={section}>Agents</p>}
              {(agentTargets.length > 0 || !activeTask) &&
                AGENT_CLIS.map((agent) => (
                  <button
                    key={`${agent}:root`}
                    className={item}
                    onClick={() => void spawnAgent(agent)}
                  >
                    <AgentLogo agent={agent} />
                    {agentDisplayName(agent)}
                    <span className="truncate font-mono text-[11px] text-muted-foreground">
                      {activeTask ? `${activeTask.slug} · root` : 'Primary · workspace root'}
                    </span>
                  </button>
                ))}
              {agentTargets.flatMap((target) => {
                const repo = workspace.repos.find((candidate) => candidate.id === target.repoId)
                return AGENT_CLIS.map((agent) => (
                  <button
                    key={`${agent}:${target.repoId}`}
                    className={item}
                    onClick={() => void spawnAgent(agent, target.repoId)}
                  >
                    <AgentLogo agent={agent} />
                    {agentDisplayName(agent)}
                    <span className="truncate font-mono text-[11px] text-muted-foreground">
                      {activeTask ? `${repo?.name} · ${target.branch}` : `Primary · ${repo?.name}`}
                    </span>
                  </button>
                ))
              })}
              {activeTask && agentTargets.length === 0 && (
                <p className="px-2.5 py-1.5 text-[11px] text-muted-foreground">
                  Create a task to launch agents in its worktrees.
                </p>
              )}

              {(state?.openTargets.length ?? 0) > 0 && <p className={section}>Open in</p>}
              {openError && (
                <p className="mx-2.5 mb-1 rounded bg-destructive/10 px-2 py-1 text-[11px] text-destructive">
                  {openError}
                </p>
              )}
              {state?.openTargets.map((t) => (
                <button
                  key={t.id}
                  className={item}
                  onClick={() => {
                    setOpenError(null)
                    void window.gris
                      .invoke('os:openIn', { path: openContext.path, appName: t.appName })
                      .then((result) => {
                        if (result.ok) onClose()
                        else setOpenError(result.message)
                      })
                  }}
                >
                  <span className="font-mono text-muted-foreground">⧉</span>
                  Open in {t.label}
                  <span className="truncate font-mono text-[11px] text-muted-foreground">
                    {openContext.label}
                  </span>
                </button>
              ))}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
