import { randomUUID } from 'node:crypto'
import { appendFile, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import type { AgentSessionRecord } from '../../src/shared/types'
import { INITIAL_APP_STATE } from '../../src/shared/types'
import { replaceState, update } from '../../src/main/store'
import {
  appendTranscriptChunk,
  listSessionHistory,
  pruneHistory,
  readTranscript,
  recordSessionExit,
  recordSessionStart
} from '../../src/main/agents/history'

// the electron stub maps userData to tmpdir(); the sessions dir is shared
// across the whole test run, so every assertion is keyed by a fresh UUID
const indexFile = join(tmpdir(), 'sessions', 'index.jsonl')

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
  beforeEach(() => {
    replaceState(structuredClone(INITIAL_APP_STATE))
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

  it('stops recording at the write cap and leaves a truncation marker', async () => {
    const id = randomUUID()
    const megabyte = 'x'.repeat(1024 * 1024)
    for (let i = 0; i < 11; i++) appendTranscriptChunk(id, megabyte)
    appendTranscriptChunk(id, 'after-the-cap')
    await recordSessionExit(id, 0)

    const { size } = await stat(join(tmpdir(), 'sessions', 'transcripts', `${id}.txt`))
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
    await expect(readFile(join(tmpdir(), 'sessions', 'transcripts', `${ids[0]}.txt`))).rejects.toThrow()
  })
})
