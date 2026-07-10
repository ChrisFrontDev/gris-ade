import { cn } from '@/lib/utils'
import { setRightPanel, useUi } from '../uiStore'

/** Right-sidebar mode toggle (files ⇄ source control), shared by both panels. */
export function PanelSwitch(): React.JSX.Element {
  const { rightPanel } = useUi()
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
                : 'agent sessions'
          }
          onClick={() => setRightPanel(mode)}
        >
          {mode}
        </button>
      ))}
    </div>
  )
}
