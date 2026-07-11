import { cn } from '@/lib/utils'
import { agentNeedsInputCount } from '@/lib/agentSessionList'
import { useAppState } from '../store'
import { setRightPanel, useUi } from '../uiStore'

/** Right-sidebar mode toggle (files ⇄ source control), shared by both panels. */
export function PanelSwitch(): React.JSX.Element {
  const { rightPanel } = useUi()
  const state = useAppState()
  const needsInput = agentNeedsInputCount(
    state?.agentSessions ?? [],
    state?.activeWorkspaceId,
    state?.activeTaskId
  )
  return (
    <div
      className="flex items-center gap-0.5"
      style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
    >
      {(['files', 'git', 'agents'] as const).map((mode) => (
        <button
          key={mode}
          className={cn(
            'rounded px-1.5 py-0.5 font-mono text-[10px]',
            rightPanel === mode
              ? 'bg-accent text-foreground'
              : 'text-muted-foreground hover:text-foreground'
          )}
          title={
            mode === 'files'
              ? 'file tree'
              : mode === 'git'
                ? 'source control (⌘⇧G)'
                : needsInput > 0
                  ? `agent sessions · ${needsInput} need input`
                  : 'agent sessions'
          }
          aria-label={
            mode === 'agents' && needsInput > 0
              ? `agent sessions, ${needsInput} need input`
              : undefined
          }
          onClick={() => setRightPanel(mode)}
        >
          {mode}
          {mode === 'agents' && needsInput > 0 && (
            <span className="ml-1 inline-flex min-w-3.5 items-center justify-center rounded-full bg-amber-400/15 px-1 text-[8px] text-amber-300 tabular-nums">
              {needsInput}
            </span>
          )}
        </button>
      ))}
    </div>
  )
}
