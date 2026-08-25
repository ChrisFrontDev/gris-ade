import { useEffect, useRef } from 'react'
import {
  FileDiff,
  FolderGit2,
  FolderOpen,
  Loader2,
  Play,
  RotateCcw,
  ScrollText,
  SquareTerminal
} from 'lucide-react'
import { cn } from '@/lib/utils'

/** Compact overflow actions for one agent-history row. */
export function AgentSessionMenu({
  title,
  anchor,
  hasTerminal,
  hasConversation,
  hasTerminalReplay,
  canResume,
  resuming,
  resumeLabel,
  canReview,
  canMoveToWorktree,
  canReveal,
  revealLabel,
  onOpenTerminal,
  onOpenConversation,
  onOpenTerminalReplay,
  onResume,
  onReview,
  onMoveToWorktree,
  onReveal,
  onClose
}: {
  title: string
  anchor: DOMRect
  hasTerminal: boolean
  hasConversation: boolean
  hasTerminalReplay: boolean
  canResume: boolean
  resuming: boolean
  resumeLabel: string
  canReview: boolean
  canMoveToWorktree: boolean
  canReveal: boolean
  revealLabel: string
  onOpenTerminal: () => void
  onOpenConversation: () => void
  onOpenTerminalReplay: () => void
  onResume: () => void
  onReview: () => void
  onMoveToWorktree: () => void
  onReveal: () => void
  onClose: () => void
}): React.JSX.Element {
  const menuRef = useRef<HTMLDivElement>(null)
  const width = 216
  const left = Math.max(8, Math.min(anchor.right - width, window.innerWidth - width - 8))
  const top = Math.max(8, Math.min(anchor.bottom + 4, window.innerHeight - 240))
  const row =
    'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[11px] outline-none hover:bg-accent focus:bg-accent disabled:pointer-events-none disabled:opacity-35'

  useEffect(() => {
    menuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
    const keydown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  }, [onClose])

  function run(action: () => void): void {
    action()
    onClose()
  }

  return (
    <>
      <div className="fixed inset-0 z-[70]" onMouseDown={onClose} onContextMenu={onClose} />
      <div
        ref={menuRef}
        className="fixed z-[80] w-[216px] rounded-lg border border-white/10 bg-panel/95 p-1.5 shadow-2xl ring-1 ring-black/50 backdrop-blur-xl"
        style={{ left, top }}
        role="menu"
        aria-label={`Actions for ${title}`}
      >
        <button
          className={row}
          disabled={!canResume || resuming}
          title={
            canResume
              ? `Resume this agent conversation in ${resumeLabel}`
              : 'This conversation cannot be resumed in its original context'
          }
          onClick={() => run(onResume)}
        >
          {resuming ? <Loader2 size={13} className="animate-spin" /> : <RotateCcw size={13} />}
          Resume conversation
        </button>
        <button
          className={row}
          disabled={!hasTerminal}
          onClick={() => run(onOpenTerminal)}
        >
          <Play size={13} /> Open live terminal
        </button>
        <button
          className={row}
          disabled={!hasConversation}
          onClick={() => run(onOpenConversation)}
        >
          <ScrollText size={13} /> Open conversation
        </button>
        <button
          className={row}
          disabled={!hasTerminalReplay}
          onClick={() => run(onOpenTerminalReplay)}
        >
          <SquareTerminal size={13} /> Open terminal replay
        </button>
        <button className={row} disabled={!canReview} onClick={() => run(onReview)}>
          <FileDiff size={13} /> Review this agent’s changes
        </button>
        <button
          className={row}
          disabled={!canMoveToWorktree}
          onClick={() => run(onMoveToWorktree)}
        >
          <FolderGit2 size={13} /> Move to worktree…
        </button>
        <div className="my-1 border-t border-border" />
        <button
          className={cn(row, !canReveal && 'hidden')}
          disabled={!canReveal}
          onClick={() => run(onReveal)}
        >
          <FolderOpen size={13} /> Reveal {revealLabel}
        </button>
      </div>
    </>
  )
}
