import { createReadStream } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import { stripVTControlCharacters } from 'node:util'
import type { AgentStructuredTranscript, AgentTranscriptMessage } from '@shared/types'

const SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_START_DELTA_MS = 5 * 60 * 1000
const PREVIEW_CHARS = 280

interface CodexThreadRow {
  id: string
  rollout_path: string
  created_at: number
  created_at_ms: number | null
  cwd: string
  title: string
  name?: string | null
}

export interface CodexSessionDocument extends AgentStructuredTranscript {
  cwd?: string
  startedAt?: string
  preview?: string
  sourcePath: string
}

export interface CodexSessionLocator {
  cwd?: string
  startedAt: string
  providerSessionId?: string
}

export interface CodexSessionOptions {
  statePath?: string
  maxStartDeltaMs?: number
}

interface CacheEntry {
  signature: string
  value: Omit<CodexSessionDocument, 'title'>
}

const documentCache = new Map<string, CacheEntry>()

function fileSignature(size: number, mtimeMs: number): string {
  return `${size}:${mtimeMs}`
}

function recordObject(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : undefined
}

function stringField(record: Record<string, unknown> | undefined, key: string): string | undefined {
  const value = record?.[key]
  return typeof value === 'string' && value.trim() ? value : undefined
}

function textContent(value: unknown): string | undefined {
  if (!Array.isArray(value)) return undefined
  const text = value
    .map((block) => stringField(recordObject(block), 'text'))
    .filter((part): part is string => part !== undefined)
    .join('\n')
    .trim()
  return text || undefined
}

function previewFor(messages: AgentTranscriptMessage[]): string | undefined {
  const message = messages.findLast((candidate) => candidate.role === 'assistant') ?? messages.at(-1)
  if (!message) return undefined
  const role = message.role === 'assistant' ? 'Agent' : 'You'
  const normalized = message.text.replace(/\s+/g, ' ').trim()
  const text =
    normalized.length <= PREVIEW_CHARS
      ? normalized
      : `${normalized.slice(0, PREVIEW_CHARS - 1).trimEnd()}…`
  return `${role}: ${text}`
}

function sameCwd(actual: string | undefined, expected: string | undefined): boolean {
  return expected === undefined || (actual !== undefined && resolve(actual) === resolve(expected))
}

function searchableText(value: string): string {
  return stripVTControlCharacters(value).toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
}

/** Guard time/CWD matching by proving this provider conversation appears in the captured PTY. */
export function codexSessionMatchesTerminal(
  document: Pick<CodexSessionDocument, 'messages'>,
  raw: string
): boolean {
  const haystack = searchableText(raw)
  if (!haystack) return false
  for (const message of [...document.messages].reverse()) {
    const normalized = searchableText(message.text)
    if (normalized.length < 8) continue
    const probes =
      normalized.length <= 80
        ? [normalized]
        : [normalized.slice(0, 80), normalized.slice(-80)]
    if (probes.some((probe) => haystack.includes(probe))) return true
  }
  return false
}

export function codexHome(): string {
  const configured = process.env.CODEX_HOME?.trim()
  return configured ? resolve(configured) : join(homedir(), '.codex')
}

async function currentStatePath(): Promise<string | undefined> {
  let files
  try {
    files = await readdir(codexHome(), { withFileTypes: true })
  } catch {
    return undefined
  }
  return files
    .filter((file) => file.isFile() && /^state_\d+\.sqlite$/.test(file.name))
    .sort((left, right) => Number(right.name.match(/\d+/)?.[0]) - Number(left.name.match(/\d+/)?.[0]))
    .map((file) => join(codexHome(), file.name))
    .at(0)
}

function readThreadRows(
  statePath: string,
  providerSessionId?: string,
  cwd?: string
): CodexThreadRow[] {
  let database: DatabaseSync | undefined
  try {
    database = new DatabaseSync(statePath, { readOnly: true })
    const threadColumns = database.prepare('PRAGMA table_info(threads)').all() as unknown as Array<{
      name: string
    }>
    const columns = `id, rollout_path, created_at, created_at_ms, cwd, title${
      threadColumns.some((column) => column.name === 'name') ? ', name' : ''
    }`
    const sql = providerSessionId
      ? `SELECT ${columns} FROM threads WHERE id = ?`
      : `SELECT ${columns} FROM threads WHERE cwd = ?`
    const parameter = providerSessionId ?? cwd
    if (!parameter) return []
    return database.prepare(sql).all(parameter) as unknown as CodexThreadRow[]
  } catch {
    return []
  } finally {
    database?.close()
  }
}

function comparableTitle(value: string | undefined): string {
  return value?.replace(/\s+/g, ' ').trim().toLocaleLowerCase() ?? ''
}

function rowTimestampMs(row: CodexThreadRow): number {
  return row.created_at_ms ?? row.created_at * 1000
}

async function matchingThreads(
  locator: CodexSessionLocator,
  statePath: string,
  maxStartDeltaMs: number
): Promise<CodexThreadRow[]> {
  if (locator.providerSessionId && !SESSION_ID_RE.test(locator.providerSessionId)) return []
  const rows = readThreadRows(statePath, locator.providerSessionId, locator.cwd)
  if (locator.providerSessionId) {
    return rows.filter((row) => sameCwd(row.cwd, locator.cwd))
  }
  if (!locator.cwd) return []
  const expected = new Date(locator.startedAt).getTime()
  if (!Number.isFinite(expected)) return []
  return rows
    .filter((row) => sameCwd(row.cwd, locator.cwd))
    .map((row) => ({ row, delta: Math.abs(rowTimestampMs(row) - expected) }))
    .filter(({ delta }) => delta <= maxStartDeltaMs)
    .sort((left, right) => left.delta - right.delta)
    .map(({ row }) => row)
}

async function parseCodexRollout(
  path: string,
  expectedSessionId: string
): Promise<Omit<CodexSessionDocument, 'title'>> {
  const file = await stat(path)
  const signature = fileSignature(file.size, file.mtimeMs)
  const cached = documentCache.get(path)
  if (cached?.signature === signature) return cached.value

  let sessionId = expectedSessionId
  let cwd: string | undefined
  let startedAt: string | undefined
  let sequence = 0
  const messages: AgentTranscriptMessage[] = []
  const reader = createInterface({ input: createReadStream(path), crlfDelay: Infinity })
  for await (const line of reader) {
    if (!line.trim()) continue
    let record: Record<string, unknown>
    try {
      record = JSON.parse(line) as Record<string, unknown>
    } catch {
      continue
    }
    const payload = recordObject(record.payload)
    if (record.type === 'session_meta') {
      sessionId = stringField(payload, 'id') ?? stringField(payload, 'session_id') ?? sessionId
      cwd = stringField(payload, 'cwd') ?? cwd
      startedAt = stringField(payload, 'timestamp') ?? stringField(record, 'timestamp') ?? startedAt
      continue
    }
    if (record.type !== 'event_msg') continue
    const payloadType = stringField(payload, 'type')
    const completedItem = payloadType === 'item_completed' ? recordObject(payload?.item) : undefined
    const completedItemType = stringField(completedItem, 'type')
    const role =
      payloadType === 'agent_message' || completedItemType === 'AgentMessage'
        ? 'assistant'
        : payloadType === 'user_message' || completedItemType === 'UserMessage'
          ? 'user'
          : undefined
    if (!role) continue
    const text =
      payloadType === 'item_completed'
        ? textContent(completedItem?.content)
        : stringField(payload, 'message')
    if (!text) continue
    messages.push({
      id: stringField(completedItem, 'id') ?? `${payloadType}:${sequence}`,
      role,
      text,
      timestamp: stringField(record, 'timestamp')
    })
    sequence += 1
  }

  const value: Omit<CodexSessionDocument, 'title'> = {
    provider: 'codex',
    sessionId,
    messages,
    cwd,
    startedAt,
    preview: previewFor(messages),
    sourcePath: path
  }
  documentCache.set(path, { signature, value })
  return value
}

async function documentForRow(
  row: CodexThreadRow,
  locator: CodexSessionLocator
): Promise<CodexSessionDocument | undefined> {
  if (!SESSION_ID_RE.test(row.id) || basename(row.rollout_path).endsWith('.jsonl') === false) {
    return undefined
  }
  try {
    const document = await parseCodexRollout(row.rollout_path, row.id)
    if (document.sessionId !== row.id || !sameCwd(document.cwd ?? row.cwd, locator.cwd)) {
      return undefined
    }
    const explicitTitle = row.name?.trim() || undefined
    const providerTitle = row.title.trim() || undefined
    const firstPrompt = document.messages.find((message) => message.role === 'user')?.text
    const title = explicitTitle ?? providerTitle
    return {
      ...document,
      title,
      titleSource: explicitTitle
        ? 'explicit'
        : providerTitle && comparableTitle(providerTitle) === comparableTitle(firstPrompt)
          ? 'prompt'
          : providerTitle
            ? 'provider'
            : undefined
    }
  } catch {
    return undefined
  }
}

async function resolveCodexSessionCandidates(
  locator: CodexSessionLocator,
  options: CodexSessionOptions = {}
): Promise<CodexSessionDocument[]> {
  const statePath = options.statePath ?? (await currentStatePath())
  if (!statePath) return []
  const rows = await matchingThreads(
    locator,
    statePath,
    options.maxStartDeltaMs ?? MAX_START_DELTA_MS
  )
  const documents = await Promise.all(rows.map((row) => documentForRow(row, locator)))
  return documents.filter((document): document is CodexSessionDocument => document !== undefined)
}

/** Resolve one Gris PTY launch through Codex's authoritative thread index and rollout JSONL. */
export async function resolveCodexSession(
  locator: CodexSessionLocator,
  options: CodexSessionOptions = {}
): Promise<CodexSessionDocument | undefined> {
  return (await resolveCodexSessionCandidates(locator, options))[0]
}

/** Legacy launches lack an exact provider id. Prove candidate ownership from
 * terminal conversation text, then prefer the newest matching thread so an
 * in-place /clear follows the conversation the user actually continued. */
export async function resolveCodexSessionForTerminal(
  locator: CodexSessionLocator,
  rawTerminal: string,
  options: CodexSessionOptions = {}
): Promise<CodexSessionDocument | undefined> {
  const candidates = await resolveCodexSessionCandidates(locator, options)
  if (locator.providerSessionId) return candidates[0]
  return candidates
    .filter((document) => codexSessionMatchesTerminal(document, rawTerminal))
    .sort((left, right) => (right.startedAt ?? '').localeCompare(left.startedAt ?? ''))[0]
}
