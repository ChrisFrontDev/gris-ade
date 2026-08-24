import { appendFileSync, mkdirSync } from 'node:fs'
import { appendFile, mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app } from 'electron'
import type {
  AgentLaunchCheckpoint,
  AgentScope,
  AgentSessionHistoryEntry,
  AgentSessionRecord,
  AgentSessionTranscript,
  AgentStructuredTranscript
} from '@shared/types'
import { agentSessionScope } from '@shared/agentScope'
import { getState } from '../store'
import {
  claudeSessionMatchesTerminal,
  claudeSessionIdFromTerminal,
  resolveClaudeSession,
  type ClaudeSessionDocument
} from './claudeSession'
import {
  resolveCodexSession,
  resolveCodexSessionForTerminal,
  type CodexSessionDocument
} from './codexSession'
import { enrichSessionTitle } from './sessionTitle'
import { pruneAgentCheckpoints } from './checkpoint'
import { transcriptPreview } from './transcriptSummary'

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
const MAX_TRANSCRIPT_CORRELATION_EDGE_BYTES = 512 * 1024
const FLUSH_MS = 1000
const TRUNCATION_MARKER = '\n--- transcript truncated at 10MB ---\n'

type StructuredHistoryMetadata = Pick<
  AgentSessionHistoryEntry,
  | 'providerSessionId'
  | 'structuredTitle'
  | 'structuredTitleSource'
  | 'messageCount'
  | 'hasStructuredTranscript'
  | 'preview'
>

type FoldedSession = AgentSessionRecord &
  Partial<StructuredHistoryMetadata> & { outputLines?: number }

const TITLE_SOURCE_RANK = {
  prompt: 0,
  generated: 1,
  provider: 2,
  explicit: 3
} as const

export interface AgentSessionRelocation {
  scope: AgentScope
  cwd?: string
  worktreeId?: string
  launchCheckpoint?: AgentLaunchCheckpoint
}

type SessionEvent =
  | ({ type: 'start' } & AgentSessionRecord)
  | {
      type: 'exit'
      id: string
      exitCode?: number
      endedAt: string
      outputLines?: number
      metadata?: Partial<StructuredHistoryMetadata>
    }
  | {
      type: 'identity'
      id: string
      providerSessionId: string
      discoveredAt: string
    }
  | ({ type: 'relocate'; id: string; relocatedAt: string } & AgentSessionRelocation)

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
const activeRecords = new Map<string, AgentSessionRecord>()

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
  activeRecords.set(rec.id, rec)
  await appendEvent({ type: 'start', ...rec })
}

export async function recordSessionExit(id: string, exitCode: number): Promise<void> {
  const outputLines = bufferedOutputLines(buffers.get(id))
  await flushTranscript(id)
  const record = activeRecords.get(id) ?? (await foldIndex()).get(id)
  const evidence = record?.providerSessionId ? '' : await transcriptCorrelationEvidence(id)
  const structured = record ? await structuredTranscriptFor(record, evidence) : undefined
  buffers.delete(id)
  activeRecords.delete(id)
  await appendEvent({
    type: 'exit',
    id,
    exitCode,
    endedAt: new Date().toISOString(),
    outputLines,
    metadata: structured ? structuredMetadata(structured) : undefined
  })
}

/** Persist provider identity as soon as a lifecycle hook reports it. This
 * survives app crashes and lets future reads bypass heuristic matching. */
export async function recordSessionProviderIdentity(
  id: string,
  providerSessionId: string
): Promise<void> {
  if (!UUID_RE.test(id) || !UUID_RE.test(providerSessionId)) return
  const active = activeRecords.get(id)
  if (active?.providerSessionId === providerSessionId) return
  if (active) active.providerSessionId = providerSessionId
  await appendEvent({
    type: 'identity',
    id,
    providerSessionId,
    discoveredAt: new Date().toISOString()
  })
}

/** Relocate future resume/review routing after a clean Primary branch is
 * promoted into a task worktree. Provider identity and transcript stay put. */
export async function recordSessionRelocation(
  id: string,
  relocation: AgentSessionRelocation
): Promise<void> {
  await appendEvent({
    type: 'relocate',
    id,
    relocatedAt: new Date().toISOString(),
    ...relocation
  })
  const active = activeRecords.get(id)
  if (active) Object.assign(active, relocation)
}

// ---------------------------------------------------------------- transcripts

interface TranscriptBuffer {
  chunks: string[]
  pendingBytes: number
  writtenBytes: number
  truncated: boolean
  timer: NodeJS.Timeout | null
  lineBreaks: number
  hasOutput: boolean
  endsWithNewline: boolean
}

const buffers = new Map<string, TranscriptBuffer>()

export function appendTranscriptChunk(id: string, data: string): void {
  if (!UUID_RE.test(id)) return
  let buf = buffers.get(id)
  if (!buf) {
    buf = {
      chunks: [],
      pendingBytes: 0,
      writtenBytes: 0,
      truncated: false,
      timer: null,
      lineBreaks: 0,
      hasOutput: false,
      endsWithNewline: false
    }
    buffers.set(id, buf)
  }
  if (buf.truncated) return
  if (buf.writtenBytes + buf.pendingBytes >= MAX_TRANSCRIPT_WRITE_BYTES) {
    buf.truncated = true
    buf.chunks.push(TRUNCATION_MARKER)
    buf.pendingBytes += TRUNCATION_MARKER.length
    trackOutput(buf, TRUNCATION_MARKER)
  } else {
    buf.chunks.push(data)
    buf.pendingBytes += data.length
    trackOutput(buf, data)
  }
  if (!buf.timer) {
    buf.timer = setTimeout(() => {
      buf.timer = null
      void flushTranscript(id)
    }, FLUSH_MS)
  }
}

function trackOutput(buffer: TranscriptBuffer, data: string): void {
  if (!data) return
  buffer.hasOutput = true
  buffer.lineBreaks += data.split('\n').length - 1
  buffer.endsWithNewline = data.endsWith('\n')
}

function bufferedOutputLines(buffer?: TranscriptBuffer): number | undefined {
  if (!buffer?.hasOutput) return undefined
  return buffer.lineBreaks + (buffer.endsWithNewline ? 0 : 1)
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
async function foldIndex(): Promise<Map<string, FoldedSession>> {
  let raw: string
  try {
    raw = await readFile(indexFile(), 'utf8')
  } catch {
    return new Map()
  }
  const byId = new Map<string, FoldedSession>()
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
        rec.outputLines = ev.outputLines
        Object.assign(rec, ev.metadata)
      }
    } else if (ev.type === 'relocate') {
      const rec = byId.get(ev.id)
      if (rec) {
        rec.scope = ev.scope
        rec.cwd = ev.cwd
        rec.worktreeId = ev.worktreeId
        rec.launchCheckpoint = ev.launchCheckpoint
      }
    } else if (ev.type === 'identity') {
      const rec = byId.get(ev.id)
      if (rec) rec.providerSessionId = ev.providerSessionId
    }
  }
  return byId
}

async function transcriptTail(id: string, size: number): Promise<string> {
  const handle = await open(transcriptPath(id), 'r')
  try {
    const length = Math.min(size, 32 * 1024)
    const buffer = Buffer.alloc(length)
    await handle.read(buffer, 0, length, Math.max(0, size - length))
    return buffer.toString('utf8')
  } finally {
    await handle.close()
  }
}

/** Correlation needs early conversation text even when a TUI recording later
 * reaches its cap. Keep IO bounded by sampling both edges of the transcript. */
async function transcriptCorrelationEvidence(id: string, knownSize?: number): Promise<string> {
  let handle
  try {
    handle = await open(transcriptPath(id), 'r')
  } catch {
    return ''
  }
  try {
    const size = knownSize ?? (await handle.stat()).size
    const edge = MAX_TRANSCRIPT_CORRELATION_EDGE_BYTES
    if (size <= edge * 2) {
      const buffer = Buffer.alloc(size)
      await handle.read(buffer, 0, size, 0)
      return buffer.toString('utf8')
    }
    const first = Buffer.alloc(edge)
    const last = Buffer.alloc(edge)
    await handle.read(first, 0, edge, 0)
    await handle.read(last, 0, edge, size - edge)
    return `${first.toString('utf8')}\n${last.toString('utf8')}`
  } finally {
    await handle.close()
  }
}

function sessionCwd(session: AgentSessionRecord): string | undefined {
  if (session.cwd) return session.cwd
  const workspace = getState().workspaces.find((candidate) => candidate.id === session.workspaceId)
  if (!workspace) return undefined
  const scope = agentSessionScope(session)
  if (scope.kind === 'primary') {
    return session.repoId
      ? workspace.repos.find((candidate) => candidate.id === session.repoId)?.path
      : workspace.path
  }
  const task = workspace.tasks.find((candidate) => candidate.id === scope.taskId)
  if (!task) return undefined
  if (session.worktreeId) {
    const exact = task.worktrees.find((candidate) => candidate.id === session.worktreeId)
    if (exact) return exact.path
  }
  if (session.repoId) {
    const repoWorktree = task.worktrees.find(
      (candidate) => candidate.repoId === session.repoId && candidate.setupState === 'ready'
    )
    if (repoWorktree) return repoWorktree.path
  }
  return task.effectiveRootPath
}

function withDurableStructuredTitle<T extends ClaudeSessionDocument | CodexSessionDocument>(
  session: FoldedSession,
  document: T
): T {
  const durableSource = session.structuredTitleSource
  if (!session.structuredTitle || !durableSource) return document
  const documentRank = document.titleSource ? TITLE_SOURCE_RANK[document.titleSource] : -1
  if (TITLE_SOURCE_RANK[durableSource] < documentRank) return document
  return {
    ...document,
    title: session.structuredTitle,
    titleSource: durableSource
  }
}

async function structuredTranscriptFor(
  session: FoldedSession,
  rawContent: string
): Promise<ClaudeSessionDocument | CodexSessionDocument | undefined> {
  if (session.agent === 'claude') {
    const providerSessionId =
      session.providerSessionId ?? claudeSessionIdFromTerminal(rawContent)
    const document = await resolveClaudeSession({
      cwd: sessionCwd(session),
      startedAt: session.startedAt,
      providerSessionId
    })
    if (!document) return undefined
    const titledDocument = withDurableStructuredTitle(session, document)
    if (providerSessionId) return enrichSessionTitle(titledDocument)
    return claudeSessionMatchesTerminal(document, rawContent)
      ? enrichSessionTitle(titledDocument)
      : undefined
  }
  if (session.agent === 'codex') {
    const locator = {
      cwd: sessionCwd(session),
      startedAt: session.startedAt,
      providerSessionId: session.providerSessionId
    }
    const document = session.providerSessionId
      ? await resolveCodexSession(locator)
      : await resolveCodexSessionForTerminal(locator, rawContent)
    if (!document) return undefined
    const titledDocument = withDurableStructuredTitle(session, document)
    return enrichSessionTitle(titledDocument)
  }
  return undefined
}

function structuredMetadata(
  document: ClaudeSessionDocument | CodexSessionDocument
): StructuredHistoryMetadata {
  return {
    providerSessionId: document.sessionId,
    structuredTitle: document.title,
    structuredTitleSource: document.titleSource,
    messageCount: document.messages.length,
    hasStructuredTranscript: document.messages.length > 0,
    preview: document.preview
  }
}

function sharedStructuredTranscript(
  document: ClaudeSessionDocument | CodexSessionDocument | undefined
): AgentStructuredTranscript | undefined {
  if (!document || document.messages.length === 0) return undefined
  return {
    provider: document.provider,
    sessionId: document.sessionId,
    title: document.title,
    titleSource: document.titleSource,
    messages: document.messages
  }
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
    const needsStructuredRefresh =
      status === 'running' ||
      !rec.providerSessionId ||
      rec.messageCount === undefined ||
      rec.hasStructuredTranscript === undefined ||
      (!rec.structuredTitle && !rec.preview) ||
      (rec.agent === 'codex' &&
        (rec.structuredTitleSource === undefined || rec.structuredTitleSource === 'prompt'))
    let hasTranscript = false
    let transcriptBytes: number | undefined
    let rawTail = ''
    let correlationEvidence = ''
    let rawPreview: string | undefined
    try {
      const s = await stat(transcriptPath(rec.id))
      hasTranscript = s.size > 0
      transcriptBytes = s.size
      if (hasTranscript) {
        rawTail = await transcriptTail(rec.id, s.size)
        correlationEvidence = needsStructuredRefresh && !rec.providerSessionId
          ? await transcriptCorrelationEvidence(rec.id, s.size)
          : rawTail
        rawPreview = transcriptPreview(rawTail)
      }
    } catch {
      // no transcript file — session produced no output
    }
    const structured = needsStructuredRefresh
      ? await structuredTranscriptFor(rec, correlationEvidence)
      : undefined
    const metadata = structured ? structuredMetadata(structured) : undefined
    const hasStructuredTranscript =
      metadata?.hasStructuredTranscript ?? rec.hasStructuredTranscript ?? false
    entries.push({
      ...rec,
      status,
      hasTranscript: hasTranscript || hasStructuredTranscript,
      transcriptBytes,
      outputLines: rec.outputLines ?? bufferedOutputLines(buffers.get(rec.id)),
      providerSessionId: metadata?.providerSessionId ?? rec.providerSessionId,
      structuredTitle: metadata?.structuredTitle ?? rec.structuredTitle,
      structuredTitleSource: metadata?.structuredTitleSource ?? rec.structuredTitleSource,
      messageCount: metadata?.messageCount ?? rec.messageCount,
      hasStructuredTranscript,
      preview: metadata?.preview ?? rec.preview ?? rawPreview
    })
  }
  entries.sort((a, b) => b.startedAt.localeCompare(a.startedAt))
  return entries.slice(0, limit)
}

/** Resolve one durable or live session without applying the history list cap. */
export async function findAgentSession(id: string): Promise<AgentSessionRecord | undefined> {
  const live = getState().agentSessions.find((session) => session.id === id)
  const durable = (await foldIndex()).get(id)
  if (!live) {
    return durable?.status === 'running' ? { ...durable, status: 'exited' } : durable
  }
  return {
    ...durable,
    ...live,
    providerSessionId: live.providerSessionId ?? durable?.providerSessionId,
    launchCheckpoint: live.launchCheckpoint ?? durable?.launchCheckpoint
  }
}

export async function readTranscript(
  id: string
): Promise<AgentSessionTranscript> {
  const raw = await readRawTranscript(id)
  const session = (await foldIndex()).get(id)
  const correlationEvidence =
    session && !session.providerSessionId
      ? await transcriptCorrelationEvidence(id)
      : raw.content
  const structured = session
    ? sharedStructuredTranscript(await structuredTranscriptFor(session, correlationEvidence))
    : undefined
  return { ...raw, structured }
}

async function readRawTranscript(
  id: string
): Promise<Omit<AgentSessionTranscript, 'structured'>> {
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
      const {
        exitCode,
        endedAt,
        outputLines,
        providerSessionId,
        structuredTitle,
        structuredTitleSource,
        messageCount,
        hasStructuredTranscript,
        preview,
        ...rest
      } = rec
      const metadata: Partial<StructuredHistoryMetadata> = {
        providerSessionId,
        structuredTitle,
        structuredTitleSource,
        messageCount,
        hasStructuredTranscript,
        preview
      }
      lines.push(
        JSON.stringify({
          type: 'start',
          ...rest,
          providerSessionId,
          status: 'running'
        } satisfies SessionEvent)
      )
      if (rec.status === 'exited' && endedAt) {
        lines.push(
          JSON.stringify({
            type: 'exit',
            id: rec.id,
            exitCode,
            endedAt,
            outputLines,
            metadata
          } satisfies SessionEvent)
        )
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
    files = []
  }
  for (const file of files) {
    const id = file.replace(/\.txt$/, '')
    if (!keptIds.has(id) && !buffers.has(id)) {
      await rm(join(transcriptsDir(), file), { force: true }).catch(() => {})
    }
  }
  await pruneAgentCheckpoints(keptIds)
}
