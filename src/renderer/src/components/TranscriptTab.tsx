import { useEffect, useRef, useState } from 'react'
import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import type {
  AgentSessionTranscript,
  AgentTranscriptMessage,
  AppState
} from '@shared/types'
import { cn } from '@/lib/utils'
import {
  initialTranscriptMode,
  terminalReplayContent,
  type TranscriptMode
} from '@/lib/transcriptPresentation'
import { AgentLogo } from './AgentLogo'

function timestampLabel(timestamp?: string): string | undefined {
  if (!timestamp) return undefined
  return new Date(timestamp).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  })
}

function ConversationMessage({
  message,
  provider
}: {
  message: AgentTranscriptMessage
  provider: 'claude' | 'codex'
}): React.JSX.Element {
  const assistant = message.role === 'assistant'
  const providerName = provider === 'claude' ? 'Claude' : 'Codex'
  return (
    <article className={cn('px-5 py-4', !assistant && 'bg-background/20')}>
      <div className="mb-2 flex items-center gap-2 text-[11px]">
        {assistant && <AgentLogo agent={provider} size={14} />}
        <span className="font-medium text-foreground">{assistant ? providerName : 'You'}</span>
        {timestampLabel(message.timestamp) && (
          <span className="font-mono text-[9px] text-muted-foreground">
            {timestampLabel(message.timestamp)}
          </span>
        )}
      </div>
      <p className="whitespace-pre-wrap break-words text-[13px] leading-6 text-foreground/90">
        {message.text}
      </p>
    </article>
  )
}

function RawTerminalTranscript({ content }: { content: string }): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const element = containerRef.current
    if (!element) return
    const terminal = new Terminal({
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
      fontSize: 13,
      disableStdin: true,
      scrollback: 20_000,
      theme: {
        background: '#121318',
        cursor: '#a9b6e8',
        selectionBackground: '#3a4160'
      }
    })
    const fit = new FitAddon()
    terminal.loadAddon(fit)
    terminal.open(element)
    fit.fit()
    terminal.write(terminalReplayContent(content), () => terminal.scrollToBottom())

    const resizeObserver = new ResizeObserver(() => fit.fit())
    resizeObserver.observe(element)
    return () => {
      resizeObserver.disconnect()
      terminal.dispose()
    }
  }, [content])

  return <div ref={containerRef} className="min-h-0 flex-1 overflow-hidden bg-term p-1" />
}

/** Provider-native conversation first, with raw PTY capture available only as an explicit replay. */
export function TranscriptTab({
  sessionId,
  state,
  initialMode = 'conversation',
  modeRequestId = 0
}: {
  sessionId: string
  state: AppState
  initialMode?: TranscriptMode
  modeRequestId?: number
}): React.JSX.Element {
  const [transcript, setTranscript] = useState<AgentSessionTranscript | null>(null)
  const [mode, setMode] = useState<TranscriptMode>(initialMode)
  const [error, setError] = useState<string | null>(null)
  const live = state.agentSessions.find((session) => session.id === sessionId)

  useEffect(() => {
    let cancelled = false
    setTranscript(null)
    setError(null)
    void window.gris
      .invoke('agent:sessionTranscript', { id: sessionId })
      .then((result) => {
        if (cancelled) return
        setTranscript(result)
      })
      .catch((cause) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause))
      })
    return () => {
      cancelled = true
    }
  }, [sessionId])

  useEffect(() => {
    setMode(initialTranscriptMode(undefined, initialMode))
  }, [initialMode, modeRequestId, sessionId])

  const structured = transcript?.structured
  const modeButton =
    'rounded px-2 py-0.5 text-[10px] outline-none hover:bg-accent hover:text-foreground focus:bg-accent'

  return (
    <div className="flex h-full min-h-0 flex-col bg-term">
      <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border px-3 font-mono text-[11px] text-muted-foreground">
        <span>{mode === 'conversation' ? 'conversation' : 'terminal replay'} · read-only</span>
        {structured?.title && (
          <span className="min-w-0 truncate text-foreground/80" title={structured.title}>
            {structured.title}
          </span>
        )}
        {live?.status === 'running' && (
          <span className="shrink-0 text-amber-400">session still running — snapshot</span>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <button
            className={cn(modeButton, mode === 'conversation' && 'bg-accent text-foreground')}
            onClick={() => setMode('conversation')}
          >
            conversation
          </button>
          <button
            className={cn(modeButton, mode === 'terminal' && 'bg-accent text-foreground')}
            disabled={!transcript?.content}
            onClick={() => setMode('terminal')}
          >
            terminal replay
          </button>
          {structured && <span>{structured.messages.length} msgs</span>}
          {transcript?.truncated && (
            <span className="text-amber-400" title="only the last 2 MB is shown">
              truncated
            </span>
          )}
          {transcript && <span>{(transcript.sizeBytes / 1024).toFixed(0)} KB</span>}
        </div>
      </div>

      {error && (
        <p className="border-b border-border bg-destructive/10 px-3 py-1 text-[11px] text-destructive">
          {error}
        </p>
      )}

      {!transcript && !error ? (
        <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
          Loading transcript…
        </div>
      ) : mode === 'conversation' ? (
        structured && structured.messages.length > 0 ? (
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto max-w-3xl divide-y divide-border/70 border-x border-border/50">
              {structured.messages.map((message) => (
                <ConversationMessage
                  key={message.id}
                  message={message}
                  provider={structured.provider}
                />
              ))}
            </div>
          </div>
        ) : (
          <div className="flex flex-1 items-center justify-center p-6 text-center">
            <div className="max-w-md rounded-lg border border-border bg-background/20 px-5 py-4">
              <p className="text-sm font-medium text-foreground">Conversation unavailable</p>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                Gris recorded terminal output, but could not safely match this session to a
                provider conversation. Raw terminal data is never shown as a conversation.
              </p>
              {transcript?.content && (
                <button
                  className="mt-3 rounded border border-border bg-background/50 px-3 py-1.5 font-mono text-[10px] text-foreground hover:bg-accent"
                  onClick={() => setMode('terminal')}
                >
                  View terminal replay
                </button>
              )}
            </div>
          </div>
        )
      ) : transcript?.content ? (
        <RawTerminalTranscript content={transcript.content} />
      ) : (
        <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
          No transcript content was recorded.
        </div>
      )}
    </div>
  )
}
