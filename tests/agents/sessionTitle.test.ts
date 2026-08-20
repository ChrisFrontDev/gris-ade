import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentStructuredTranscript } from '../../src/shared/types'
import {
  cleanGeneratedSessionTitle,
  configureSessionTitleGenerator,
  enrichSessionTitle
} from '../../src/main/agents/sessionTitle'

function transcript(
  overrides: Partial<AgentStructuredTranscript> = {}
): AgentStructuredTranscript {
  return {
    provider: 'codex',
    sessionId: 'provider-session',
    title: 'Can I have more than one CLI terminal and orchestrate agents?',
    titleSource: 'prompt',
    messages: [
      {
        id: 'first-user-message',
        role: 'user',
        text: 'Can I have more than one CLI terminal and orchestrate agents?'
      }
    ],
    ...overrides
  }
}

afterEach(() => {
  configureSessionTitleGenerator(undefined)
})

describe('agent session title generation', () => {
  it('replaces a literal-prompt title with a bounded generated title', async () => {
    const generator = vi.fn().mockResolvedValue('Multi-Agent CLI Orchestration')
    configureSessionTitleGenerator(generator)

    await expect(enrichSessionTitle(transcript())).resolves.toMatchObject({
      title: 'Multi-Agent CLI Orchestration',
      titleSource: 'generated'
    })
    expect(generator).toHaveBeenCalledWith({
      provider: 'codex',
      sessionId: 'provider-session',
      firstPrompt: 'Can I have more than one CLI terminal and orchestrate agents?'
    })
  })

  it('never replaces explicit or provider-generated titles', async () => {
    const generator = vi.fn().mockResolvedValue('Replacement')
    configureSessionTitleGenerator(generator)

    await expect(
      enrichSessionTitle(transcript({ title: 'User Chosen Name', titleSource: 'explicit' }))
    ).resolves.toMatchObject({ title: 'User Chosen Name', titleSource: 'explicit' })
    await expect(
      enrichSessionTitle(transcript({ title: 'Provider Summary', titleSource: 'provider' }))
    ).resolves.toMatchObject({ title: 'Provider Summary', titleSource: 'provider' })
    expect(generator).not.toHaveBeenCalled()
  })

  it('does not send another provider\'s prompt to Codex title generation', async () => {
    const generator = vi.fn().mockResolvedValue('Cross-Provider Title')
    configureSessionTitleGenerator(generator)

    await expect(
      enrichSessionTitle(
        transcript({ provider: 'claude', title: undefined, titleSource: undefined })
      )
    ).resolves.toMatchObject({ provider: 'claude', title: undefined })
    expect(generator).not.toHaveBeenCalled()
  })

  it('keeps the prompt fallback when generation is unavailable', async () => {
    configureSessionTitleGenerator(async () => undefined)
    await expect(enrichSessionTitle(transcript())).resolves.toMatchObject({
      title: 'Can I have more than one CLI terminal and orchestrate agents?',
      titleSource: 'prompt'
    })
  })

  it('cleans labels, wrapping syntax, excess words, and long output', () => {
    expect(cleanGeneratedSessionTitle('```text\nTitle: Multi-Agent CLI Orchestration\n```')).toBe(
      'Multi-Agent CLI Orchestration'
    )
    expect(
      cleanGeneratedSessionTitle(
        'One two three four five six seven eight nine ten words that should disappear'
      )
    ).toBe('One two three four five six seven eight')
    expect(cleanGeneratedSessionTitle('x')).toBeUndefined()
  })
})
