import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import {
  codexSessionMatchesTerminal,
  resolveCodexSession,
  resolveCodexSessionForTerminal
} from '../../src/main/agents/codexSession'

function jsonl(records: unknown[]): string {
  return records.map((record) => JSON.stringify(record)).join('\n') + '\n'
}

async function fixture(
  root: string,
  cwd: string,
  sessionId: string,
  timestamp: string,
  title = 'Identify current model',
  conversationRecords: unknown[] = [
    {
      timestamp: '2026-07-10T17:04:08.309Z',
      type: 'event_msg',
      payload: { type: 'user_message', message: 'qual é o seu modelo ?' }
    },
    {
      timestamp: '2026-07-10T17:04:10.708Z',
      type: 'event_msg',
      payload: { type: 'agent_message', message: 'Sou o Codex, baseado no GPT‑5.' }
    },
    {
      timestamp: '2026-07-10T17:04:10.709Z',
      type: 'response_item',
      payload: {
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text: 'duplicate response item' }]
      }
    }
  ]
): Promise<{ statePath: string; rolloutPath: string }> {
  const statePath = join(root, 'state_5.sqlite')
  const rolloutPath = join(root, `rollout-${sessionId}.jsonl`)
  await mkdir(root, { recursive: true })
  await writeFile(
    rolloutPath,
    jsonl([
      {
        timestamp,
        type: 'session_meta',
        payload: { id: sessionId, session_id: sessionId, timestamp, cwd }
      },
      ...conversationRecords,
      {
        timestamp: '2026-07-10T17:04:10.720Z',
        type: 'event_msg',
        payload: { type: 'token_count', info: {} }
      }
    ]),
    'utf8'
  )

  const database = new DatabaseSync(statePath)
  database.exec(`
    CREATE TABLE threads (
      id TEXT PRIMARY KEY,
      rollout_path TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      created_at_ms INTEGER,
      cwd TEXT NOT NULL,
      title TEXT NOT NULL
    )
  `)
  const createdAtMs = new Date(timestamp).getTime()
  database
    .prepare(
      'INSERT INTO threads (id, rollout_path, created_at, created_at_ms, cwd, title) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(sessionId, rolloutPath, Math.floor(createdAtMs / 1000), createdAtMs, cwd, title)
  database.close()
  return { statePath, rolloutPath }
}

describe('Codex structured sessions', () => {
  it('reads the native SQLite title and only conversational rollout events', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gris-codex-state-'))
    const cwd = '/tmp/gris/codex-worktree'
    const sessionId = randomUUID()
    const startedAt = '2026-07-10T17:04:01.744Z'
    const { statePath } = await fixture(root, cwd, sessionId, startedAt)

    const session = await resolveCodexSession(
      { cwd, startedAt, providerSessionId: sessionId },
      { statePath }
    )

    expect(session).toMatchObject({
      provider: 'codex',
      sessionId,
      title: 'Identify current model',
      titleSource: 'provider',
      preview: 'Agent: Sou o Codex, baseado no GPT‑5.'
    })
    expect(session?.messages).toEqual([
      expect.objectContaining({ role: 'user', text: 'qual é o seu modelo ?' }),
      expect.objectContaining({ role: 'assistant', text: 'Sou o Codex, baseado no GPT‑5.' })
    ])
  })

  it('prefers an explicit Codex thread name over the prompt-derived fallback', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gris-codex-state-'))
    const cwd = '/tmp/gris/codex-named-worktree'
    const sessionId = randomUUID()
    const startedAt = '2026-08-20T10:55:42.387Z'
    const firstPrompt = 'can i have more than 1 cli terminals and can you orchestrate agents?'
    const { statePath } = await fixture(root, cwd, sessionId, startedAt, firstPrompt, [
      {
        timestamp: startedAt,
        type: 'event_msg',
        payload: { type: 'user_message', message: firstPrompt }
      }
    ])
    const database = new DatabaseSync(statePath)
    database.exec('ALTER TABLE threads ADD COLUMN name TEXT')
    database.prepare('UPDATE threads SET name = ? WHERE id = ?').run(
      'Multi-Agent CLI Orchestration',
      sessionId
    )
    database.close()

    const session = await resolveCodexSession(
      { cwd, startedAt, providerSessionId: sessionId },
      { statePath }
    )

    expect(session).toMatchObject({
      title: 'Multi-Agent CLI Orchestration',
      titleSource: 'explicit'
    })
  })

  it('marks a native Codex title copied from the first prompt as a fallback', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gris-codex-state-'))
    const cwd = '/tmp/gris/codex-prompt-title-worktree'
    const sessionId = randomUUID()
    const startedAt = '2026-08-20T10:55:42.387Z'
    const firstPrompt = 'Can I orchestrate multiple Codex agents?'
    const { statePath } = await fixture(root, cwd, sessionId, startedAt, firstPrompt, [
      {
        timestamp: startedAt,
        type: 'event_msg',
        payload: { type: 'user_message', message: firstPrompt }
      }
    ])

    const session = await resolveCodexSession(
      { cwd, startedAt, providerSessionId: sessionId },
      { statePath }
    )

    expect(session).toMatchObject({ title: firstPrompt, titleSource: 'prompt' })
  })

  it('reads Codex 0.148 item-completed messages without duplicating response items', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gris-codex-state-'))
    const cwd = '/tmp/gris/codex-0148-worktree'
    const sessionId = randomUUID()
    const startedAt = '2026-08-20T10:55:42.387Z'
    const title = 'Can I orchestrate multiple Codex agents?'
    const { statePath } = await fixture(root, cwd, sessionId, startedAt, title, [
      {
        timestamp: '2026-08-20T11:37:05.012Z',
        type: 'event_msg',
        payload: {
          type: 'item_completed',
          item: {
            type: 'UserMessage',
            id: 'user-message',
            content: [{ type: 'text', text: 'Can I run more than one Codex agent?' }]
          }
        }
      },
      {
        timestamp: '2026-08-20T11:37:05.013Z',
        type: 'response_item',
        payload: {
          type: 'message',
          role: 'user',
          content: [{ type: 'input_text', text: 'duplicate user response item' }]
        }
      },
      {
        timestamp: '2026-08-20T11:37:09.049Z',
        type: 'event_msg',
        payload: {
          type: 'item_completed',
          item: {
            type: 'AgentMessage',
            id: 'agent-message',
            content: [
              { type: 'Text', text: 'Yes.' },
              { type: 'Text', text: 'Use one worktree per editing agent.' }
            ],
            phase: 'final_answer'
          }
        }
      },
      {
        timestamp: '2026-08-20T11:37:09.050Z',
        type: 'response_item',
        payload: {
          type: 'message',
          role: 'assistant',
          content: [{ type: 'output_text', text: 'duplicate assistant response item' }]
        }
      },
      {
        timestamp: '2026-08-20T11:37:09.051Z',
        type: 'event_msg',
        payload: {
          type: 'item_completed',
          item: { type: 'Reasoning', content: [{ type: 'Text', text: 'not conversation' }] }
        }
      }
    ])

    const session = await resolveCodexSession(
      { cwd, startedAt, providerSessionId: sessionId },
      { statePath }
    )

    expect(session).toMatchObject({
      provider: 'codex',
      sessionId,
      title,
      preview: 'Agent: Yes. Use one worktree per editing agent.'
    })
    expect(session?.messages).toEqual([
      expect.objectContaining({
        id: 'user-message',
        role: 'user',
        text: 'Can I run more than one Codex agent?'
      }),
      expect.objectContaining({
        id: 'agent-message',
        role: 'assistant',
        text: 'Yes.\nUse one worktree per editing agent.'
      })
    ])
    expect(
      codexSessionMatchesTerminal(
        session!,
        '\u001b[2JYes.\nUse one worktree per editing agent.'
      )
    ).toBe(true)
  })

  it('matches the nearest thread by cwd/start time and rejects unrelated terminal output', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gris-codex-state-'))
    const cwd = '/tmp/gris/codex-running-worktree'
    const sessionId = randomUUID()
    const startedAt = '2026-07-10T17:04:01.744Z'
    const { statePath } = await fixture(root, cwd, sessionId, startedAt)

    const session = await resolveCodexSession(
      { cwd, startedAt: '2026-07-10T17:04:00.000Z' },
      { statePath }
    )
    expect(session?.sessionId).toBe(sessionId)
    expect(codexSessionMatchesTerminal(session!, 'Codex is ready.')).toBe(false)
    expect(
      codexSessionMatchesTerminal(session!, '\u001b[2Jqual é o seu modelo ?\nSou o Codex')
    ).toBe(true)
  })

  it('selects the newest terminal-correlated thread after an in-place conversation reset', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gris-codex-state-'))
    const cwd = '/tmp/gris/codex-reset-worktree'
    const firstSessionId = randomUUID()
    const secondSessionId = randomUUID()
    const startedAt = '2026-07-10T17:04:01.744Z'
    const { statePath } = await fixture(root, cwd, firstSessionId, startedAt, 'ls', [
      {
        timestamp: startedAt,
        type: 'event_msg',
        payload: { type: 'user_message', message: 'ls' }
      },
      {
        timestamp: '2026-07-10T17:04:03.000Z',
        type: 'event_msg',
        payload: { type: 'agent_message', message: 'I will list the workspace.' }
      }
    ])
    const secondStartedAt = '2026-07-10T17:04:18.000Z'
    const secondRolloutPath = join(root, `rollout-${secondSessionId}.jsonl`)
    const secondPrompt = 'Integrate Sentry into the provider API'
    const secondResponse = 'The provider needs a dedicated Sentry project and safe tracing defaults.'
    await writeFile(
      secondRolloutPath,
      jsonl([
        {
          timestamp: secondStartedAt,
          type: 'session_meta',
          payload: {
            id: secondSessionId,
            session_id: secondSessionId,
            timestamp: secondStartedAt,
            cwd
          }
        },
        {
          timestamp: secondStartedAt,
          type: 'event_msg',
          payload: { type: 'user_message', message: secondPrompt }
        },
        {
          timestamp: '2026-07-10T17:04:20.000Z',
          type: 'event_msg',
          payload: { type: 'agent_message', message: secondResponse }
        }
      ]),
      'utf8'
    )
    const database = new DatabaseSync(statePath)
    const secondCreatedAtMs = new Date(secondStartedAt).getTime()
    database
      .prepare(
        'INSERT INTO threads (id, rollout_path, created_at, created_at_ms, cwd, title) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(
        secondSessionId,
        secondRolloutPath,
        Math.floor(secondCreatedAtMs / 1000),
        secondCreatedAtMs,
        cwd,
        secondPrompt
      )
    database.close()

    const session = await resolveCodexSessionForTerminal(
      { cwd, startedAt },
      `\u001b[2J${secondResponse}`,
      { statePath }
    )

    expect(session).toMatchObject({
      sessionId: secondSessionId,
      title: secondPrompt,
      titleSource: 'prompt'
    })
    await expect(
      resolveCodexSessionForTerminal({ cwd, startedAt }, 'unrelated terminal', { statePath })
    ).resolves.toBeUndefined()
  })

  it('refuses an invalid provider id instead of querying an arbitrary thread', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gris-codex-state-'))
    const cwd = '/tmp/gris/codex-invalid-id'
    const { statePath } = await fixture(root, cwd, randomUUID(), '2026-07-10T17:04:01.744Z')

    await expect(
      resolveCodexSession(
        { cwd, startedAt: '2026-07-10T17:04:01.744Z', providerSessionId: '../bad' },
        { statePath }
      )
    ).resolves.toBeUndefined()
  })
})
