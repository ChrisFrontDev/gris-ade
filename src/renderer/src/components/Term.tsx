import { useEffect, useRef } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { PUSH } from '@shared/ipc'

/** An xterm view bound to an existing main-process PTY session. */
export function Term({ ptyId, onExit }: { ptyId: string; onExit?: (code: number) => void }): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    const term = new Terminal({
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
      fontSize: 13,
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
    void window.gris.invoke('pty:resize', { id: ptyId, cols: term.cols, rows: term.rows })

    const offData = window.gris.on(PUSH.ptyData, ({ id, data }) => {
      if (id === ptyId) term.write(data)
    })
    const offExit = window.gris.on(PUSH.ptyExit, ({ id, exitCode }) => {
      if (id === ptyId) onExit?.(exitCode)
    })
    const onInput = term.onData((data) => {
      void window.gris.invoke('pty:write', { id: ptyId, data })
    })
    const resizeObserver = new ResizeObserver(() => {
      fit.fit()
      void window.gris.invoke('pty:resize', { id: ptyId, cols: term.cols, rows: term.rows })
    })
    resizeObserver.observe(el)

    return () => {
      offData()
      offExit()
      onInput.dispose()
      resizeObserver.disconnect()
      term.dispose()
    }
  }, [ptyId, onExit])

  return <div ref={containerRef} className="h-full min-h-0 overflow-hidden bg-term p-1" />
}
