import { useEffect, useState } from 'react'
import { PUSH } from '@shared/ipc'
import type { WorkspaceRoot } from '@shared/types'
import { cn } from '@/lib/utils'
import { repoColor } from '@/lib/repoHue'
import { activeWorkspace, useAppState } from './store'
import { activateTab, closeTab, markTerminalExited, openTerminalTab, useUi, type Tab } from './uiStore'
import { Sidebar } from './components/Sidebar'
import { StatusBar } from './components/StatusBar'
import { FilePanel } from './components/FilePanel'
import { Term } from './components/Term'
import { TaskWizard } from './components/TaskWizard'
import { ReviewView } from './screens/ReviewView'
import { WorkspaceView } from './screens/WorkspaceView'

function TabStrip({ workspace }: { workspace: WorkspaceRoot }): React.JSX.Element {
  const ui = useUi()

  async function newTerminal(repoId?: string, repoName?: string): Promise<void> {
    const session = await window.gris.invoke('pty:openScoped', { workspaceId: workspace.id, repoId })
    openTerminalTab({ ...session, repoName })
  }

  return (
    <div
      className="flex h-11 shrink-0 items-center gap-0.5 border-b border-border px-2"
      style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
    >
      {ui.tabs.map((tab: Tab) => (
        <div
          key={tab.id}
          className={cn(
            'group flex max-w-52 cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1.5',
            tab.id === ui.activeTabId
              ? 'bg-accent text-foreground'
              : 'text-muted-foreground hover:text-foreground'
          )}
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          onClick={() => activateTab(tab.id)}
        >
          {tab.kind === 'terminal' && (
            <span
              className="h-1.5 w-1.5 shrink-0 rounded-full"
              style={{
                background: tab.repoName ? repoColor(tab.repoName) : 'oklch(0.6 0.02 260)'
              }}
            />
          )}
          <span
            className={cn('truncate text-xs', tab.kind === 'terminal' && 'font-mono text-[11px]')}
          >
            {tab.label}
          </span>
          {tab.kind !== 'overview' && (
            <button
              className="ml-0.5 shrink-0 rounded px-0.5 leading-none text-muted-foreground opacity-0 hover:text-foreground group-hover:opacity-100"
              onClick={(e) => {
                e.stopPropagation()
                closeTab(tab.id)
              }}
            >
              ×
            </button>
          )}
        </div>
      ))}
      <div className="relative" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
        <select
          className="w-7 cursor-pointer appearance-none rounded-md border-0 bg-transparent px-2 py-1 text-center text-sm text-muted-foreground hover:bg-accent hover:text-foreground"
          value=""
          title="New terminal…"
          onChange={(e) => {
            const value = e.target.value
            if (value === '') return
            if (value === '__root__') void newTerminal()
            else {
              const repo = workspace.repos.find((r) => r.id === value)
              void newTerminal(value, repo?.name)
            }
            e.target.value = ''
          }}
        >
          <option value="">+</option>
          <option value="__root__">terminal: effective root</option>
          {workspace.repos.map((repo) => (
            <option key={repo.id} value={repo.id}>
              terminal: {repo.name}
            </option>
          ))}
        </select>
      </div>
    </div>
  )
}

export default function App(): React.JSX.Element {
  const state = useAppState()
  const workspace = activeWorkspace(state)
  const ui = useUi()
  const [showWizard, setShowWizard] = useState(false)

  useEffect(() => {
    return window.gris.on(PUSH.ptyExit, ({ id }) => markTerminalExited(id))
  }, [])

  if (!workspace || !state) {
    return (
      <div
        className="flex h-screen items-center justify-center"
        style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
      >
        <div className="text-center" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
          <p className="mb-1 font-mono text-sm font-semibold tracking-widest text-muted-foreground">
            GRIS ADE
          </p>
          <p className="mb-4 text-xs text-muted-foreground">
            One task, many repos. Add a workspace folder to begin.
          </p>
          <button
            className="rounded-md bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground hover:opacity-90"
            onClick={() => void window.gris.invoke('workspace:pickAndAdd', undefined)}
          >
            Add workspace…
          </button>
        </div>
      </div>
    )
  }

  const activeTab = ui.tabs.find((t) => t.id === ui.activeTabId) ?? ui.tabs[0]

  return (
    <div className="flex h-screen flex-col">
      <div className="flex min-h-0 flex-1">
        <Sidebar state={state} onNewTask={() => setShowWizard(true)} />

        <div className="flex min-w-0 flex-1 flex-col">
          <TabStrip workspace={workspace} />
          <div className="relative min-h-0 flex-1">
            {/* overview / review render only when active; terminals stay
                mounted so xterm keeps its scrollback across tab switches */}
            {activeTab.kind === 'overview' && (
              <div className="h-full overflow-y-auto p-4">
                <WorkspaceView workspace={workspace} state={state} />
              </div>
            )}
            {activeTab.kind === 'review' &&
              (() => {
                const task = workspace.tasks.find((t) => t.id === activeTab.taskId)
                return task ? (
                  <ReviewView
                    workspace={workspace}
                    task={task}
                    onClose={() => closeTab(activeTab.id)}
                  />
                ) : null
              })()}
            {ui.tabs
              .filter((t): t is Extract<Tab, { kind: 'terminal' }> => t.kind === 'terminal')
              .map((tab) => (
                <div
                  key={tab.id}
                  className={cn(
                    'absolute inset-0 bg-term p-1',
                    tab.id !== ui.activeTabId && 'invisible'
                  )}
                >
                  <Term ptyId={tab.ptyId} />
                </div>
              ))}
          </div>
        </div>

        <FilePanel workspace={workspace} />
      </div>

      <StatusBar workspace={workspace} state={state} />

      {showWizard && <TaskWizard workspace={workspace} onClose={() => setShowWizard(false)} />}
    </div>
  )
}
