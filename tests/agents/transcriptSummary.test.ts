import { describe, expect, it } from 'vitest'
import { transcriptPreview } from '../../src/main/agents/transcriptSummary'

describe('transcriptPreview', () => {
  it('strips ANSI, ignores terminal metadata, and keeps the latest conversational text', () => {
    const raw = [
      '\u001b[32mAgent: I will inspect the workspace.\u001b[0m',
      'model: gpt-5',
      'permissions: bypass',
      '\u001b[36mAgent: The implementation is complete and all checks pass.\u001b[0m'
    ].join('\n')
    expect(transcriptPreview(raw)).toBe(
      'Agent: The implementation is complete and all checks pass.'
    )
  })

  it('uses the latest redraw and de-duplicates repeated output', () => {
    expect(transcriptPreview('thinking 10%\rthinking 100%\nDone\nDone\n')).toBe(
      'thinking 100% Done'
    )
  })

  it('returns undefined for terminal decoration without meaningful content', () => {
    expect(transcriptPreview('\u001b[2J────\n│  │\n> /tmp/project\n')).toBeUndefined()
  })
})
