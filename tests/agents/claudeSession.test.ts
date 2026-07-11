import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  claudeProjectDirectory,
  claudeSessionIdFromTerminal,
  claudeSessionMatchesTerminal,
  resolveClaudeSession
} from '../../src/main/agents/claudeSession'

function jsonl(records: unknown[]): string {
  return records.map((record) => JSON.stringify(record)).join('\n') + '\n'
}

async function fixture(
  projectsRoot: string,
  cwd: string,
  sessionId: string,
  timestamp: string,
  title = 'Identify current model'
): Promise<void> {
  const directory = claudeProjectDirectory(cwd, projectsRoot)
  await mkdir(directory, { recursive: true })
  await writeFile(
    join(directory, `${sessionId}.jsonl`),
    jsonl([
      {
        type: 'user',
        uuid: 'user-1',
        sessionId,
        cwd,
        timestamp,
        message: { content: 'which model are you?' }
      },
      { type: 'ai-title', sessionId, aiTitle: title },
      {
        type: 'assistant',
        uuid: 'assistant-1',
        sessionId,
        cwd,
        timestamp: new Date(new Date(timestamp).getTime() + 1000).toISOString(),
        message: {
          id: 'provider-message-1',
          content: [
            {
              type: 'text',
              text: "I'm Claude Opus 4.8 — running with the 1M-token context window."
            },
            { type: 'tool_use', name: 'Bash', input: { command: 'pwd' } }
          ]
        }
      },
      {
        type: 'user',
        uuid: 'tool-result',
        sessionId,
        cwd,
        timestamp,
        message: { content: [{ type: 'tool_result', content: '/tmp/project' }] }
      },
      {
        type: 'assistant',
        uuid: 'sidechain',
        sessionId,
        cwd,
        timestamp,
        isSidechain: true,
        message: { content: [{ type: 'text', text: 'internal subagent output' }] }
      }
    ]),
    'utf8'
  )
}

describe('Claude Code structured sessions', () => {
  it('extracts the provider title and only conversational user/assistant text', async () => {
    const projectsRoot = await mkdtemp(join(tmpdir(), 'gris-claude-projects-'))
    const cwd = '/tmp/gris/example-worktree'
    const sessionId = randomUUID()
    const startedAt = '2026-07-10T16:36:43.196Z'
    await fixture(projectsRoot, cwd, sessionId, startedAt)

    const session = await resolveClaudeSession(
      { cwd, startedAt, providerSessionId: sessionId },
      { projectsRoot }
    )

    expect(session).toMatchObject({
      provider: 'claude',
      sessionId,
      title: 'Identify current model',
      preview: "Agent: I'm Claude Opus 4.8 — running with the 1M-token context window."
    })
    expect(session?.messages).toEqual([
      expect.objectContaining({ id: 'user-1', role: 'user', text: 'which model are you?' }),
      expect.objectContaining({
        id: 'assistant-1',
        role: 'assistant',
        text: "I'm Claude Opus 4.8 — running with the 1M-token context window."
      })
    ])
  })

  it('matches a running session by cwd and nearest structured timestamp', async () => {
    const projectsRoot = await mkdtemp(join(tmpdir(), 'gris-claude-projects-'))
    const cwd = '/tmp/gris/running-worktree'
    const expectedId = randomUUID()
    const otherId = randomUUID()
    await fixture(projectsRoot, cwd, expectedId, '2026-07-10T10:00:02.000Z', 'Expected session')
    await fixture(projectsRoot, cwd, otherId, '2026-07-10T10:02:00.000Z', 'Other session')

    const session = await resolveClaudeSession(
      { cwd, startedAt: '2026-07-10T10:00:00.000Z' },
      { projectsRoot }
    )
    expect(session?.sessionId).toBe(expectedId)
    expect(session?.title).toBe('Expected session')
  })

  it('extracts the precise provider id from Claude resume output', () => {
    const first = randomUUID()
    const last = randomUUID()
    expect(
      claudeSessionIdFromTerminal(
        `Resume this session with: claude --resume ${first}\nclaude --resume ${last}`
      )
    ).toBe(last)
    expect(claudeSessionIdFromTerminal('ordinary terminal output')).toBeUndefined()
  })

  it('rejects ambiguous time matches when the provider conversation is absent from the PTY', async () => {
    const projectsRoot = await mkdtemp(join(tmpdir(), 'gris-claude-projects-'))
    const cwd = '/tmp/gris/parallel-worktree'
    const sessionId = randomUUID()
    await fixture(projectsRoot, cwd, sessionId, '2026-07-10T10:00:01.000Z')
    const session = await resolveClaudeSession(
      { cwd, startedAt: '2026-07-10T10:00:00.000Z' },
      { projectsRoot }
    )
    expect(session).toBeTruthy()
    expect(claudeSessionMatchesTerminal(session!, 'Claude Code is ready.')).toBe(false)
    expect(
      claudeSessionMatchesTerminal(
        session!,
        '\u001b[2Jwhich model are you?\u001b[10GClaude Opus 4.8 is running.'
      )
    ).toBe(true)
  })
})
