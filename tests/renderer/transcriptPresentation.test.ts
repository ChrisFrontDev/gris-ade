import { describe, expect, it } from 'vitest'
import {
  initialTranscriptMode,
  terminalReplayContent
} from '../../src/renderer/src/lib/transcriptPresentation'

describe('transcript presentation', () => {
  it('opens structured messages as a conversation', () => {
    expect(
      initialTranscriptMode({
        provider: 'claude',
        sessionId: 'provider-session',
        messages: [{ id: 'one', role: 'assistant', text: 'Done.' }]
      })
    ).toBe('conversation')
    expect(initialTranscriptMode()).toBe('conversation')
    expect(initialTranscriptMode(undefined, 'terminal')).toBe('terminal')
  })

  it('keeps alternate-screen content visible after a TUI exits', () => {
    const raw = '\u001b[?1049hconversation\u001b[?1049l'
    expect(terminalReplayContent(raw)).toBe('\u001b[?1049hconversation')
  })
})
