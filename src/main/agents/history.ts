import { appendFileSync, mkdirSync } from 'node:fs'
import { appendFile, mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app } from 'electron'
import type { AgentSessionHistoryEntry, AgentSessionRecord } from '@shared/types'
import { getState } from '../store'

/**
 * Durable agent-session history: an append-only JSONL event index plus one
 * raw-ANSI transcript file per session, under userData/sessions. The
 * in-state agentSessions list stays transient (and capped) — this is the
 * superset that survives restarts. PTY data is buffered and flushed to
 * disk on a debounce; it NEVER flows through the state store (update()
 * broadcasts the full AppState on every call).
 *
 * Retention: MAX_SESSIONS newest sessions; a session's transcript stops
 * recording at MAX_TRANSCRIPT_WRITE_BYTES; readers get at most the last
 * MAX_TRANSCRIPT_READ_BYTES (matches the live PTY buffer cap).
 */

const MAX_SESSIONS = 200
const MAX_TRANSCRIPT_WRITE_BYTES = 10 * 1024 * 1024
const MAX_TRANSCRIPT_READ_BYTES = 2 * 1024 * 1024
const FLUSH_MS = 1000
const TRUNCATION_MARKER = '\n--- transcript truncated at 10MB ---\n'

type SessionEvent =
  | ({ type: 'start' } & AgentSessionRecord)
  | { type: 'exit'; id: string; exitCode?: number; endedAt: string }

function historyDir(): string {
  return join(app.getPath('userData'), 'sessions')
}
function transcriptsDir(): string {
  return join(historyDir(), 'transcripts')
}
function indexFile(): string {
  return join(historyDir(), 'index.jsonl')
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Session ids are used as file names — anything but a UUID is refused. */
function transcriptPath(id: string): string {
  if (!UUID_RE.test(id)) throw new Error(`Invalid session id: ${id}`)
  return join(transcriptsDir(), `${id}.txt`)
}

async function appendEvent(ev: SessionEvent): Promise<void> {
  await mkdir(historyDir(), { recursive: true })
  await appendFile(indexFile(), JSON.stringify(ev) + '\n')
}

export async function recordSessionStart(rec: AgentSessionRecord): Promise<void> {
  await appendEvent({ type: 'start', ...rec })
}

export async function recordSessionExit(id: string, exitCode: number): Promise<void> {
  await flushTranscript(id)
  buffers.delete(id)
  await appendEvent({ type: 'exit', id, exitCode, endedAt: new Date().toISOString() })
}

// ---------------------------------------------------------------- transcripts

interface TranscriptBuffer {
  chunks: string[]
  pendingBytes: number
  writtenBytes: number
  truncated: boolean
  timer: NodeJS.Timeout | null
}

const buffers = new Map<string, TranscriptBuffer>()

export function appendTranscriptChunk(id: string, data: string): void {
  if (!UUID_RE.test(id)) return
  let buf = buffers.get(id)
  if (!buf) {
    buf = { chunks: [], pendingBytes: 0, writtenBytes: 0, truncated: false, timer: null }
    buffers.set(id, buf)
  }
  if (buf.truncated) return
  if (buf.writtenBytes + buf.pendingBytes >= MAX_TRANSCRIPT_WRITE_BYTES) {
    buf.truncated = true
    buf.chunks.push(TRUNCATION_MARKER)
    buf.pendingBytes += TRUNCATION_MARKER.length
  } else {
    buf.chunks.push(data)
    buf.pendingBytes += data.length
  }
  if (!buf.timer) {
    buf.timer = setTimeout(() => {
      buf.timer = null
      void flushTranscript(id)
    }, FLUSH_MS)
  }
}

async function flushTranscript(id: string): Promise<void> {
  const buf = buffers.get(id)
  if (!buf || buf.chunks.length === 0) return
  const data = buf.chunks.join('')
  buf.chunks = []
  buf.pendingBytes = 0
  buf.writtenBytes += data.length
  if (buf.timer) {
    clearTimeout(buf.timer)
    buf.timer = null
  }
  await mkdir(transcriptsDir(), { recursive: true })
  await appendFile(transcriptPath(id), data)
}

/** before-quit path: PTYs are about to be killed and exit events may never
 *  land — sync IO is justified exactly once, here. */
export function flushAllTranscriptsSync(): void {
  for (const [id, buf] of buffers) {
    if (buf.timer) {
      clearTimeout(buf.timer)
      buf.timer = null
    }
    if (buf.chunks.length === 0) continue
    try {
      mkdirSync(transcriptsDir(), { recursive: true })
      appendFileSync(transcriptPath(id), buf.chunks.join(''))
    } catch {
      // best-effort — quitting anyway
    }
    buf.chunks = []
    buf.pendingBytes = 0
  }
}

// --------------------------------------------------------------------- reads

/** Fold the append-only event log into one record per session. Tolerates a
 *  torn last line (crash mid-append). */
async function foldIndex(): Promise<Map<string, AgentSessionRecord>> {
  let raw: string
  try {
    raw = await readFile(indexFile(), 'utf8')
  } catch {
    return new Map()
  }
  const byId = new Map<string, AgentSessionRecord>()
  for (const line of raw.split('\n')) {
    if (line.trim() === '') continue
    let ev: SessionEvent
    try {
      ev = JSON.parse(line) as SessionEvent
    } catch {
      continue // torn or corrupt line — skip, keep the rest
    }
    if (ev.type === 'start') {
      const { type: _type, ...rec } = ev
      byId.set(rec.id, rec)
    } else if (ev.type === 'exit') {
      const rec = byId.get(ev.id)
      if (rec) {
        rec.status = 'exited'
        rec.exitCode = ev.exitCode
        rec.endedAt = ev.endedAt
      }
    }
  }
  return byId
}

export async function listSessionHistory(limit = 100): Promise<AgentSessionHistoryEntry[]> {
  const byId = await foldIndex()
  // live state is authoritative for running sessions; a start without an
  // exit that is NOT live means the app crashed or quit — exit code unknown
  const liveRunning = new Set(
    getState()
      .agentSessions.filter((s) => s.status === 'running')
      .map((s) => s.id)
  )
  const entries: AgentSessionHistoryEntry[] = []
  for (const rec of byId.values()) {
    const status = rec.status === 'running' && !liveRunning.has(rec.id) ? 'exited' : rec.status
    let hasTranscript = false
    let transcriptBytes: number | undefined
    try {
      const s = await stat(transcriptPath(rec.id))
      hasTranscript = s.size > 0
      transcriptBytes = s.size
    } catch {
      // no transcript file — session produced no output
    }
    entries.push({ ...rec, status, hasTranscript, transcriptBytes })
  }
  entries.sort((a, b) => b.startedAt.localeCompare(a.startedAt))
  return entries.slice(0, limit)
}

export async function readTranscript(
  id: string
): Promise<{ content: string; truncated: boolean; sizeBytes: number }> {
  const path = transcriptPath(id) // validates the id
  let handle
  try {
    handle = await open(path, 'r')
  } catch {
    return { content: '', truncated: false, sizeBytes: 0 }
  }
  try {
    const { size } = await handle.stat()
    const truncated = size > MAX_TRANSCRIPT_READ_BYTES
    const length = truncated ? MAX_TRANSCRIPT_READ_BYTES : size
    const position = truncated ? size - MAX_TRANSCRIPT_READ_BYTES : 0
    const buffer = Buffer.alloc(length)
    await handle.read(buffer, 0, length, position)
    return { content: buffer.toString('utf8'), truncated, sizeBytes: size }
  } finally {
    await handle.close()
  }
}

// ----------------------------------------------------------------- retention

/** Keep the newest `keep` sessions: compact the index (tmp + rename, like
 *  persistence.ts) and unlink transcripts nothing references. Best-effort,
 *  called once at startup. */
export async function pruneHistory(keep = MAX_SESSIONS): Promise<void> {
  const byId = await foldIndex()
  if (byId.size === 0) return

  const kept = [...byId.values()]
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .slice(0, keep)
  const keptIds = new Set(kept.map((r) => r.id))

  if (byId.size > keep) {
    // re-emit the folded records as events, oldest first
    const lines: string[] = []
    for (const rec of [...kept].reverse()) {
      const { exitCode, endedAt, ...rest } = rec
      lines.push(JSON.stringify({ type: 'start', ...rest, status: 'running' } satisfies SessionEvent))
      if (rec.status === 'exited' && endedAt) {
        lines.push(JSON.stringify({ type: 'exit', id: rec.id, exitCode, endedAt } satisfies SessionEvent))
      }
    }
    const tmp = `${indexFile()}.tmp`
    await writeFile(tmp, lines.join('\n') + '\n', 'utf8')
    await rename(tmp, indexFile())
  }

  let files: string[]
  try {
    files = await readdir(transcriptsDir())
  } catch {
    return
  }
  for (const file of files) {
    const id = file.replace(/\.txt$/, '')
    if (!keptIds.has(id) && !buffers.has(id)) {
      await rm(join(transcriptsDir(), file), { force: true }).catch(() => {})
    }
  }
}
