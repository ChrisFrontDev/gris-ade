import type { AgentStructuredTranscript } from '@shared/types'

export type TranscriptMode = 'conversation' | 'terminal'

export function initialTranscriptMode(
  _structured?: AgentStructuredTranscript,
  requested: TranscriptMode = 'conversation'
): TranscriptMode {
  return requested
}

/**
 * Full-screen TUIs restore the original terminal buffer on exit. Removing
 * that final buffer switch keeps the captured alternate screen visible in a
 * read-only replay instead of ending on an empty terminal.
 */
export function terminalReplayContent(content: string): string {
  return content.replace(/\u001b\[\?(?:47|1047|1049)l/g, '')
}
