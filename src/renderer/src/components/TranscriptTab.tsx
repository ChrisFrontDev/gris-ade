import { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import type { AppState } from '@shared/types'

/**
 * Read-only view of a recorded agent-session transcript. Rendering through
 * a disabled-stdin xterm keeps the ANSI output faithful (colors, spinners,
 * TUI frames) without any stripping heuristics. The view is a snapshot of
 * what has been flushed to disk — for a still-running session, reopen to
 * see more.
 */
export function TranscriptTab({
  sessionId,
  state
}: {
  sessionId: string
  state: AppState
}): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null)
  const [meta, setMeta] = useState<{ truncated: boolean; sizeBytes: number } | null>(null)
  const [error, setError] = useState<string | null>(null)

  // the session may still be in the transient list (running/recent)
  const live = state.agentSessions.find((s) => s.id === sessionId)

  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    const term = new Terminal({
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
      fontSize: 13,
      disableStdin: true,
      scrollback: 20_000,
      theme: {
        background: '#121318', // --term-bg
        cursor: '#a9b6e8',
        selectionBackground: '#3a4160'
      }
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(el)
    fit.fit()

    void window.gris
      .invoke('agent:sessionTranscript', { id: sessionId })
      .then(({ content, truncated, sizeBytes }) => {
        setMeta({ truncated, sizeBytes })
        term.write(content)
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))

    const resizeObserver = new ResizeObserver(() => fit.fit())
    resizeObserver.observe(el)

    return () => {
      resizeObserver.disconnect()
      term.dispose()
    }
  }, [sessionId])

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border px-3 font-mono text-[11px] text-muted-foreground">
        <span>transcript · read-only</span>
        {live?.status === 'running' && (
          <span className="text-amber-400">session still running — snapshot</span>
        )}
        {meta?.truncated && (
          <span className="text-amber-400" title="only the last 2 MB is shown">
            truncated
          </span>
        )}
        {meta && <span className="ml-auto">{(meta.sizeBytes / 1024).toFixed(0)} KB</span>}
      </div>
      {error && (
        <p className="border-b border-border bg-destructive/10 px-3 py-1 text-[11px] text-destructive">
          {error}
        </p>
      )}
      <div ref={containerRef} className="min-h-0 flex-1 overflow-hidden bg-term p-1" />
    </div>
  )
}
