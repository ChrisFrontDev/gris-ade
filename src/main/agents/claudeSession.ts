import { createReadStream } from 'node:fs'
import { open, readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { stripVTControlCharacters } from 'node:util'
import type { AgentStructuredTranscript, AgentTranscriptMessage } from '@shared/types'

const SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const HEAD_BYTES = 128 * 1024
const MAX_START_DELTA_MS = 5 * 60 * 1000
const PREVIEW_CHARS = 280

interface ClaudeSessionInspection {
  sessionId?: string
  cwd?: string
  startedAt?: string
}

export interface ClaudeSessionDocument extends AgentStructuredTranscript {
  cwd?: string
  startedAt?: string
  preview?: string
  sourcePath: string
}

export interface ClaudeSessionLocator {
  cwd?: string
  startedAt: string
  providerSessionId?: string
}

export interface ClaudeSessionOptions {
  projectsRoot?: string
  maxStartDeltaMs?: number
}

interface CacheEntry<T> {
  signature: string
  value: T
}

const inspectionCache = new Map<string, CacheEntry<ClaudeSessionInspection>>()
const documentCache = new Map<string, CacheEntry<ClaudeSessionDocument>>()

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

function contentText(content: unknown): string | undefined {
  if (typeof content === 'string') return content.trim() || undefined
  if (!Array.isArray(content)) return undefined
  const text = content
    .flatMap((block) => {
      const record = recordObject(block)
      return record?.type === 'text' && typeof record.text === 'string' ? [record.text] : []
    })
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

export function claudeProjectsRoot(): string {
  const configured = process.env.CLAUDE_CONFIG_DIR?.trim()
  return join(configured ? resolve(configured) : join(homedir(), '.claude'), 'projects')
}

/** Claude Code replaces path separators with dashes for its per-project history directory. */
export function claudeProjectDirectory(
  cwd: string,
  projectsRoot = claudeProjectsRoot()
): string {
  return join(projectsRoot, resolve(cwd).replace(/[\\/]/g, '-'))
}

/** Precise provider identity emitted by Claude Code when a TUI session exits. */
export function claudeSessionIdFromTerminal(raw: string): string | undefined {
  const matches = [
    ...stripVTControlCharacters(raw).matchAll(/\bclaude\s+--resume\s+([0-9a-f-]{36})\b/gi)
  ]
  const id = matches.at(-1)?.[1]
  return id && SESSION_ID_RE.test(id) ? id : undefined
}

function searchableText(value: string): string {
  return stripVTControlCharacters(value).toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
}

/** Guard time-based matching by proving provider conversation text is present in this PTY capture. */
export function claudeSessionMatchesTerminal(
  document: Pick<ClaudeSessionDocument, 'messages'>,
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

async function inspectClaudeSession(path: string): Promise<ClaudeSessionInspection> {
  const file = await stat(path)
  const signature = fileSignature(file.size, file.mtimeMs)
  const cached = inspectionCache.get(path)
  if (cached?.signature === signature) return cached.value

  const handle = await open(path, 'r')
  try {
    const length = Math.min(file.size, HEAD_BYTES)
    const buffer = Buffer.alloc(length)
    await handle.read(buffer, 0, length, 0)
    const inspection: ClaudeSessionInspection = {}
    for (const line of buffer.toString('utf8').split('\n')) {
      if (!line.trim()) continue
      let record: Record<string, unknown>
      try {
        record = JSON.parse(line) as Record<string, unknown>
      } catch {
        continue
      }
      inspection.sessionId ??= stringField(record, 'sessionId')
      inspection.cwd ??= stringField(record, 'cwd')
      inspection.startedAt ??= stringField(record, 'timestamp')
      if (inspection.sessionId && inspection.cwd && inspection.startedAt) break
    }
    inspectionCache.set(path, { signature, value: inspection })
    return inspection
  } finally {
    await handle.close()
  }
}

async function parseClaudeSession(path: string): Promise<ClaudeSessionDocument> {
  const file = await stat(path)
  const signature = fileSignature(file.size, file.mtimeMs)
  const cached = documentCache.get(path)
  if (cached?.signature === signature) return cached.value

  let sessionId = basename(path, '.jsonl')
  let cwd: string | undefined
  let startedAt: string | undefined
  let title: string | undefined
  let sequence = 0
  const messages: AgentTranscriptMessage[] = []
  const messageIndex = new Map<string, number>()
  const reader = createInterface({
    input: createReadStream(path, { encoding: 'utf8' }),
    crlfDelay: Infinity
  })

  for await (const line of reader) {
    if (!line.trim()) continue
    let record: Record<string, unknown>
    try {
      record = JSON.parse(line) as Record<string, unknown>
    } catch {
      continue // a currently-running session may end with a partial JSONL record
    }
    sessionId = stringField(record, 'sessionId') ?? sessionId
    cwd ??= stringField(record, 'cwd')
    startedAt ??= stringField(record, 'timestamp')
    if (record.type === 'ai-title') {
      title = stringField(record, 'aiTitle') ?? title
      continue
    }
    if ((record.type !== 'user' && record.type !== 'assistant') || record.isSidechain === true) {
      continue
    }
    const message = recordObject(record.message)
    const text = contentText(message?.content)
    if (!text) continue
    const role = record.type
    const id = stringField(record, 'uuid') ?? stringField(message, 'id') ?? `${role}:${sequence++}`
    const item: AgentTranscriptMessage = {
      id,
      role,
      text,
      timestamp: stringField(record, 'timestamp')
    }
    const existing = messageIndex.get(id)
    if (existing === undefined) {
      messageIndex.set(id, messages.length)
      messages.push(item)
    } else {
      messages[existing] = item
    }
  }

  const value: ClaudeSessionDocument = {
    provider: 'claude',
    sessionId,
    title,
    titleSource: title ? 'provider' : undefined,
    messages,
    cwd,
    startedAt,
    preview: previewFor(messages),
    sourcePath: path
  }
  documentCache.set(path, { signature, value })
  return value
}

function sameCwd(actual: string | undefined, expected: string | undefined): boolean {
  return expected === undefined || (actual !== undefined && resolve(actual) === resolve(expected))
}

async function candidateById(
  providerSessionId: string,
  cwd: string | undefined,
  projectsRoot: string
): Promise<string | undefined> {
  if (!SESSION_ID_RE.test(providerSessionId)) return undefined
  const candidates: string[] = []
  if (cwd) {
    candidates.push(join(claudeProjectDirectory(cwd, projectsRoot), `${providerSessionId}.jsonl`))
  }
  try {
    const directories = await readdir(projectsRoot, { withFileTypes: true })
    for (const directory of directories) {
      if (directory.isDirectory()) {
        candidates.push(join(projectsRoot, directory.name, `${providerSessionId}.jsonl`))
      }
    }
  } catch {
    return undefined
  }
  for (const path of [...new Set(candidates)]) {
    try {
      const inspected = await inspectClaudeSession(path)
      if (inspected.sessionId === providerSessionId && sameCwd(inspected.cwd, cwd)) return path
    } catch {
      // candidate is absent, unreadable, or not this provider session
    }
  }
  return undefined
}

async function candidateByStart(
  cwd: string,
  startedAt: string,
  projectsRoot: string,
  maxStartDeltaMs: number
): Promise<string | undefined> {
  const directory = claudeProjectDirectory(cwd, projectsRoot)
  let files
  try {
    files = await readdir(directory, { withFileTypes: true })
  } catch {
    return undefined
  }
  const expected = new Date(startedAt).getTime()
  if (!Number.isFinite(expected)) return undefined
  let best: { path: string; delta: number } | undefined
  for (const file of files) {
    if (!file.isFile() || !file.name.endsWith('.jsonl')) continue
    const path = join(directory, file.name)
    try {
      const inspected = await inspectClaudeSession(path)
      if (!sameCwd(inspected.cwd, cwd) || !inspected.startedAt) continue
      const actual = new Date(inspected.startedAt).getTime()
      if (!Number.isFinite(actual)) continue
      const delta = Math.abs(actual - expected)
      if (delta <= maxStartDeltaMs && (!best || delta < best.delta)) best = { path, delta }
    } catch {
      // ignore malformed/unreadable candidate and continue matching
    }
  }
  return best?.path
}

/** Resolve one Gris PTY launch to Claude Code's structured JSONL session. */
export async function resolveClaudeSession(
  locator: ClaudeSessionLocator,
  options: ClaudeSessionOptions = {}
): Promise<ClaudeSessionDocument | undefined> {
  const projectsRoot = options.projectsRoot ?? claudeProjectsRoot()
  const byId = locator.providerSessionId
    ? await candidateById(locator.providerSessionId, locator.cwd, projectsRoot)
    : undefined
  const path =
    byId ??
    (locator.cwd
      ? await candidateByStart(
          locator.cwd,
          locator.startedAt,
          projectsRoot,
          options.maxStartDeltaMs ?? MAX_START_DELTA_MS
        )
      : undefined)
  if (!path) return undefined
  try {
    const document = await parseClaudeSession(path)
    return sameCwd(document.cwd, locator.cwd) ? document : undefined
  } catch {
    return undefined
  }
}
