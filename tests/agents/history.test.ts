import { randomUUID } from 'node:crypto'
import { appendFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { app } from 'electron'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentSessionRecord } from '../../src/shared/types'
import { INITIAL_APP_STATE } from '../../src/shared/types'
import { replaceState, update } from '../../src/main/store'
import { claudeProjectDirectory } from '../../src/main/agents/claudeSession'
import {
  appendTranscriptChunk,
  flushAllTranscriptsSync,
  listSessionHistory,
  pruneHistory,
  readTranscript,
  recordSessionExit,
  recordSessionProviderIdentity,
  recordSessionRelocation,
  recordSessionStart
} from '../../src/main/agents/history'
import { configureSessionTitleGenerator } from '../../src/main/agents/sessionTitle'

const historyRoot = join(tmpdir(), `gris-history-test-${randomUUID()}`)
const indexFile = join(historyRoot, 'sessions', 'index.jsonl')

function makeRecord(id: string, startedAt = new Date().toISOString()): AgentSessionRecord {
  return {
    id,
    title: 'claude · repo',
    workspaceId: 'ws',
    taskId: 'task',
    repoId: 'repo',
    worktreeId: 'wt',
    agent: 'claude',
    status: 'running',
    startedAt
  }
}

describe('agent session history', () => {
  beforeAll(() => {
    vi.spyOn(app, 'getPath').mockReturnValue(historyRoot)
  })

  afterAll(async () => {
    vi.restoreAllMocks()
    await rm(historyRoot, { recursive: true, force: true })
  })

  beforeEach(() => {
    replaceState(structuredClone(INITIAL_APP_STATE))
    configureSessionTitleGenerator(undefined)
  })

  it('folds start + exit into one exited entry', async () => {
    const id = randomUUID()
    await recordSessionStart(makeRecord(id))
    await recordSessionExit(id, 3)

    const entry = (await listSessionHistory(1000)).find((s) => s.id === id)
    expect(entry).toMatchObject({ title: 'claude · repo', status: 'exited', exitCode: 3 })
    expect(entry?.endedAt).toBeTruthy()
    expect(entry?.hasTranscript).toBe(false)
  })

  it('preserves launch checkpoints while legacy records remain readable', async () => {
    const id = randomUUID()
    await recordSessionStart({
      ...makeRecord(id),
      launchCheckpoint: {
        version: 1,
        capturedAt: '2026-08-05T12:00:00.000Z',
        repos: [{ repoId: 'repo', worktreeId: 'wt', head: 'abc123', files: [] }]
      }
    })

    const entry = (await listSessionHistory(1000)).find((session) => session.id === id)
    expect(entry?.launchCheckpoint).toMatchObject({
      version: 1,
      repos: [{ repoId: 'repo', worktreeId: 'wt', head: 'abc123' }]
    })
    expect(entry?.taskId).toBe('task')
  })

  it('relocates durable resume and checkpoint targets without changing provider identity', async () => {
    const id = randomUUID()
    await recordSessionStart({
      ...makeRecord(id),
      scope: { kind: 'primary' },
      taskId: undefined,
      worktreeId: undefined,
      providerSessionId: 'provider-session-123',
      launchCheckpoint: {
        version: 1,
        capturedAt: '2026-08-05T12:00:00.000Z',
        repos: [{ repoId: 'repo', head: 'abc123', files: [] }]
      }
    })
    await recordSessionRelocation(id, {
      scope: { kind: 'task', taskId: 'promoted-task' },
      cwd: '/workspace/worktrees/promoted/repo',
      worktreeId: 'promoted-worktree',
      launchCheckpoint: {
        version: 1,
        capturedAt: '2026-08-05T12:00:00.000Z',
        repos: [
          {
            repoId: 'repo',
            worktreeId: 'promoted-worktree',
            head: 'abc123',
            files: []
          }
        ]
      }
    })

    const entry = (await listSessionHistory(1000)).find((session) => session.id === id)
    expect(entry).toMatchObject({
      scope: { kind: 'task', taskId: 'promoted-task' },
      cwd: '/workspace/worktrees/promoted/repo',
      worktreeId: 'promoted-worktree',
      providerSessionId: 'provider-session-123'
    })
    expect(entry?.launchCheckpoint?.repos[0].worktreeId).toBe('promoted-worktree')
  })

  it('a start with no exit and no live session folds to exited/unknown (crash path)', async () => {
    const id = randomUUID()
    await recordSessionStart(makeRecord(id))

    const entry = (await listSessionHistory(1000)).find((s) => s.id === id)
    expect(entry?.status).toBe('exited')
    expect(entry?.exitCode).toBeUndefined()
  })

  it('live state stays authoritative for running sessions', async () => {
    const id = randomUUID()
    const rec = makeRecord(id)
    await recordSessionStart(rec)
    update((draft) => {
      draft.agentSessions.push(rec)
    })

    const entry = (await listSessionHistory(1000)).find((s) => s.id === id)
    expect(entry?.status).toBe('running')
  })

  it('persists provider identity before exit so crash history can resolve exactly', async () => {
    const id = randomUUID()
    const providerSessionId = randomUUID()
    await recordSessionStart(makeRecord(id))
    await recordSessionProviderIdentity(id, providerSessionId)

    const entry = (await listSessionHistory(1000)).find((session) => session.id === id)
    expect(entry).toMatchObject({ providerSessionId, status: 'exited' })
  })

  it('records transcripts; exit flushes; readTranscript returns the content', async () => {
    const id = randomUUID()
    await recordSessionStart(makeRecord(id))
    appendTranscriptChunk(id, 'hello ')
    appendTranscriptChunk(id, '[32mworld[0m\n')
    await recordSessionExit(id, 0)

    const transcript = await readTranscript(id)
    expect(transcript.content).toBe('hello [32mworld[0m\n')
    expect(transcript.truncated).toBe(false)
    expect(transcript.sizeBytes).toBeGreaterThan(0)

    const entry = (await listSessionHistory(1000)).find((s) => s.id === id)
    expect(entry?.hasTranscript).toBe(true)
    expect(entry?.transcriptBytes).toBe(transcript.sizeBytes)
  })

  it('returns a cleaned preview and recorded output-line count for history rows', async () => {
    const id = randomUUID()
    await recordSessionStart(makeRecord(id))
    appendTranscriptChunk(id, '\u001b[32mAgent: Inspecting the workspace.\u001b[0m\n')
    appendTranscriptChunk(id, 'Agent: The requested changes are complete.\n')
    await recordSessionExit(id, 0)

    const entry = (await listSessionHistory(1000)).find((session) => session.id === id)
    expect(entry).toMatchObject({
      outputLines: 2,
      preview: 'Agent: The requested changes are complete.'
    })
  })

  it('enriches Claude history and transcript reads from the provider JSONL', async () => {
    const previousConfig = process.env.CLAUDE_CONFIG_DIR
    const configDir = await mkdtemp(join(tmpdir(), 'gris-claude-config-'))
    process.env.CLAUDE_CONFIG_DIR = configDir
    try {
      const id = randomUUID()
      const providerSessionId = randomUUID()
      const cwd = join(tmpdir(), `gris-worktree-${randomUUID()}`)
      const startedAt = '2026-07-10T16:36:42.294Z'
      const projectDir = claudeProjectDirectory(cwd, join(configDir, 'projects'))
      await mkdir(projectDir, { recursive: true })
      await writeFile(
        join(projectDir, `${providerSessionId}.jsonl`),
        [
          JSON.stringify({
            type: 'user',
            uuid: 'user-message',
            sessionId: providerSessionId,
            cwd,
            timestamp: '2026-07-10T16:36:43.196Z',
            message: { content: 'which model are you?' }
          }),
          JSON.stringify({
            type: 'ai-title',
            sessionId: providerSessionId,
            aiTitle: 'Identify current model'
          }),
          JSON.stringify({
            type: 'assistant',
            uuid: 'assistant-message',
            sessionId: providerSessionId,
            cwd,
            timestamp: '2026-07-10T16:36:44.196Z',
            message: { content: [{ type: 'text', text: "I'm Claude Opus 4.8." }] }
          })
        ].join('\n') + '\n',
        'utf8'
      )
      await recordSessionStart({ ...makeRecord(id, startedAt), cwd })
      appendTranscriptChunk(id, `Resume this session with: claude --resume ${providerSessionId}\n`)
      await recordSessionExit(id, 0)

      const entry = (await listSessionHistory(1000)).find((session) => session.id === id)
      expect(entry).toMatchObject({
        providerSessionId,
        structuredTitle: 'Identify current model',
        messageCount: 2,
        hasStructuredTranscript: true,
        preview: "Agent: I'm Claude Opus 4.8."
      })
      const transcript = await readTranscript(id)
      expect(transcript.structured).toMatchObject({
        provider: 'claude',
        sessionId: providerSessionId,
        title: 'Identify current model'
      })
      expect(transcript.structured?.messages.map((message) => message.role)).toEqual([
        'user',
        'assistant'
      ])
    } finally {
      if (previousConfig === undefined) delete process.env.CLAUDE_CONFIG_DIR
      else process.env.CLAUDE_CONFIG_DIR = previousConfig
    }
  })

  it('enriches Codex history and transcript reads from the native thread database', async () => {
    const previousHome = process.env.CODEX_HOME
    const codexHome = await mkdtemp(join(tmpdir(), 'gris-codex-home-'))
    process.env.CODEX_HOME = codexHome
    try {
      const id = randomUUID()
      const providerSessionId = randomUUID()
      const cwd = join(tmpdir(), `gris-codex-worktree-${randomUUID()}`)
      const startedAt = '2026-07-10T17:04:01.310Z'
      const rolloutPath = join(codexHome, `rollout-${providerSessionId}.jsonl`)
      await writeFile(
        rolloutPath,
        [
          JSON.stringify({
            timestamp: '2026-07-10T17:04:01.744Z',
            type: 'session_meta',
            payload: { id: providerSessionId, session_id: providerSessionId, cwd }
          }),
          JSON.stringify({
            timestamp: '2026-07-10T17:04:08.309Z',
            type: 'event_msg',
            payload: {
              type: 'item_completed',
              item: {
                type: 'UserMessage',
                id: 'codex-user-message',
                content: [{ type: 'text', text: 'qual é o seu modelo ?' }]
              }
            }
          }),
          JSON.stringify({
            timestamp: '2026-07-10T17:04:10.708Z',
            type: 'event_msg',
            payload: {
              type: 'item_completed',
              item: {
                type: 'AgentMessage',
                id: 'codex-agent-message',
                content: [{ type: 'Text', text: 'Sou o Codex, baseado no GPT‑5.' }],
                phase: 'final_answer'
              }
            }
          })
        ].join('\n') + '\n',
        'utf8'
      )
      const database = new DatabaseSync(join(codexHome, 'state_5.sqlite'))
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
      const createdAtMs = new Date('2026-07-10T17:04:01.744Z').getTime()
      database
        .prepare(
          'INSERT INTO threads (id, rollout_path, created_at, created_at_ms, cwd, title) VALUES (?, ?, ?, ?, ?, ?)'
        )
        .run(
          providerSessionId,
          rolloutPath,
          Math.floor(createdAtMs / 1000),
          createdAtMs,
          cwd,
          'qual é o seu modelo ?'
        )
      database.close()

      configureSessionTitleGenerator(async ({ firstPrompt }) => {
        expect(firstPrompt).toBe('qual é o seu modelo ?')
        return 'Identify Current Model'
      })

      await recordSessionStart({
        ...makeRecord(id, startedAt),
        agent: 'codex',
        title: 'codex · feat-improve-agent-sessions (root)',
        cwd
      })
      appendTranscriptChunk(id, '\u001b[2Jqual é o seu modelo ?\nSou o Codex, baseado no GPT‑5.\n')
      await recordSessionExit(id, 0)

      const entry = (await listSessionHistory(1000)).find((session) => session.id === id)
      expect(entry).toMatchObject({
        providerSessionId,
        structuredTitle: 'Identify Current Model',
        structuredTitleSource: 'generated',
        messageCount: 2,
        hasStructuredTranscript: true,
        preview: 'Agent: Sou o Codex, baseado no GPT‑5.'
      })
      configureSessionTitleGenerator(undefined)
      const transcript = await readTranscript(id)
      expect(transcript.structured).toMatchObject({
        provider: 'codex',
        sessionId: providerSessionId,
        title: 'Identify Current Model',
        titleSource: 'generated'
      })
    } finally {
      if (previousHome === undefined) delete process.env.CODEX_HOME
      else process.env.CODEX_HOME = previousHome
    }
  })

  it('recovers the newest correlated Codex thread from the beginning of a capped-style transcript', async () => {
    const previousHome = process.env.CODEX_HOME
    const codexHome = await mkdtemp(join(tmpdir(), 'gris-codex-reset-home-'))
    process.env.CODEX_HOME = codexHome
    try {
      const id = randomUUID()
      const firstProviderSessionId = randomUUID()
      const secondProviderSessionId = randomUUID()
      const cwd = join(tmpdir(), `gris-codex-reset-worktree-${randomUUID()}`)
      const startedAt = '2026-07-10T17:04:01.000Z'
      const secondStartedAt = '2026-07-10T17:04:18.000Z'
      const secondPrompt = 'Integrate Sentry into the provider API'
      const secondResponse =
        'The provider needs a dedicated Sentry project and safe tracing defaults.'
      const firstRolloutPath = join(codexHome, `rollout-${firstProviderSessionId}.jsonl`)
      const secondRolloutPath = join(codexHome, `rollout-${secondProviderSessionId}.jsonl`)
      await writeFile(
        firstRolloutPath,
        [
          JSON.stringify({
            timestamp: startedAt,
            type: 'session_meta',
            payload: { id: firstProviderSessionId, session_id: firstProviderSessionId, cwd }
          }),
          JSON.stringify({
            timestamp: startedAt,
            type: 'event_msg',
            payload: { type: 'user_message', message: 'ls' }
          }),
          JSON.stringify({
            timestamp: '2026-07-10T17:04:03.000Z',
            type: 'event_msg',
            payload: { type: 'agent_message', message: 'I will list the workspace.' }
          })
        ].join('\n') + '\n',
        'utf8'
      )
      await writeFile(
        secondRolloutPath,
        [
          JSON.stringify({
            timestamp: secondStartedAt,
            type: 'session_meta',
            payload: { id: secondProviderSessionId, session_id: secondProviderSessionId, cwd }
          }),
          JSON.stringify({
            timestamp: secondStartedAt,
            type: 'event_msg',
            payload: { type: 'user_message', message: secondPrompt }
          }),
          JSON.stringify({
            timestamp: '2026-07-10T17:04:20.000Z',
            type: 'event_msg',
            payload: { type: 'agent_message', message: secondResponse }
          })
        ].join('\n') + '\n',
        'utf8'
      )
      const database = new DatabaseSync(join(codexHome, 'state_5.sqlite'))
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
      const insert = database.prepare(
        'INSERT INTO threads (id, rollout_path, created_at, created_at_ms, cwd, title) VALUES (?, ?, ?, ?, ?, ?)'
      )
      for (const [providerSessionId, rolloutPath, timestamp, title] of [
        [firstProviderSessionId, firstRolloutPath, startedAt, 'ls'],
        [secondProviderSessionId, secondRolloutPath, secondStartedAt, secondPrompt]
      ] as const) {
        const createdAtMs = new Date(timestamp).getTime()
        insert.run(
          providerSessionId,
          rolloutPath,
          Math.floor(createdAtMs / 1000),
          createdAtMs,
          cwd,
          title
        )
      }
      database.close()

      configureSessionTitleGenerator(async ({ sessionId, firstPrompt }) => {
        expect(sessionId).toBe(secondProviderSessionId)
        expect(firstPrompt).toBe(secondPrompt)
        return 'Integrate Sentry Provider Observability'
      })
      await recordSessionStart({
        ...makeRecord(id, startedAt),
        agent: 'codex',
        cwd
      })
      appendTranscriptChunk(id, `\u001b[2J${secondResponse}\n`)
      appendTranscriptChunk(id, 'x'.repeat(3 * 1024 * 1024))
      flushAllTranscriptsSync()
      const runningTranscript = await readTranscript(id)
      expect(runningTranscript.structured).toMatchObject({
        sessionId: secondProviderSessionId,
        title: 'Integrate Sentry Provider Observability'
      })
      await recordSessionExit(id, 0)

      const entry = (await listSessionHistory(1000)).find((session) => session.id === id)
      expect(entry).toMatchObject({
        providerSessionId: secondProviderSessionId,
        structuredTitle: 'Integrate Sentry Provider Observability',
        structuredTitleSource: 'generated',
        preview: `Agent: ${secondResponse}`
      })
    } finally {
      configureSessionTitleGenerator(undefined)
      if (previousHome === undefined) delete process.env.CODEX_HOME
      else process.env.CODEX_HOME = previousHome
    }
  })

  it('stops recording at the write cap and leaves a truncation marker', async () => {
    const id = randomUUID()
    const megabyte = 'x'.repeat(1024 * 1024)
    for (let i = 0; i < 11; i++) appendTranscriptChunk(id, megabyte)
    appendTranscriptChunk(id, 'after-the-cap')
    await recordSessionExit(id, 0)

    const { size } = await stat(join(historyRoot, 'sessions', 'transcripts', `${id}.txt`))
    expect(size).toBeLessThanOrEqual(10 * 1024 * 1024 + 100)
    const tail = await readTranscript(id)
    expect(tail.content).toContain('--- transcript truncated at 10MB ---')
    expect(tail.content).not.toContain('after-the-cap')
  })

  it('rejects non-UUID ids (transcript paths are derived from them)', async () => {
    await expect(readTranscript('../../../etc/passwd')).rejects.toThrow(/invalid session id/i)
    appendTranscriptChunk('../evil', 'data') // silently ignored, no throw
  })

  it('skips torn/corrupt index lines instead of failing the whole list', async () => {
    const id = randomUUID()
    await recordSessionStart(makeRecord(id))
    await appendFile(indexFile, '{"type":"start","id":"torn-li') // crash mid-append

    const entries = await listSessionHistory(1000)
    expect(entries.find((s) => s.id === id)).toBeTruthy()
  })

  it('prune keeps the newest N sessions and unlinks orphaned transcripts', async () => {
    const ids = [randomUUID(), randomUUID(), randomUUID()]
    const base = Date.now()
    for (const [i, id] of ids.entries()) {
      await recordSessionStart(makeRecord(id, new Date(base + i * 1000).toISOString()))
      appendTranscriptChunk(id, `transcript of ${id}`)
      await recordSessionExit(id, 0)
    }

    await pruneHistory(2)

    const entries = await listSessionHistory(1000)
    expect(entries).toHaveLength(2)
    expect(entries.map((s) => s.id)).toEqual([ids[2], ids[1]])
    // survivors keep exit info and transcripts; the pruned one loses its file
    expect(entries[0]).toMatchObject({ status: 'exited', exitCode: 0, hasTranscript: true })
    await expect(
      readFile(join(historyRoot, 'sessions', 'transcripts', `${ids[0]}.txt`))
    ).rejects.toThrow()
  })
})
