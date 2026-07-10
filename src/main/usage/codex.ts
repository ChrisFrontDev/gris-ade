import { open, readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { ProviderUsage, UsageWindow } from '@shared/types'
import { clampPercent, epochSecondsToIso, usageDisabled, type UsageFetchResult } from './common'

/**
 * Codex CLI usage limits. Primary source is the live backend endpoint the CLI
 * itself uses (chatgpt.com/backend-api/wham/usage, auth from ~/.codex/auth.json).
 * Fallback when offline / auth rejected: the newest session rollout .jsonl, whose
 * token_count events carry a rate_limits snapshot — as fresh as the last codex turn.
 * Like the claude adapter, we never refresh tokens (they rotate under the CLI).
 */

const USAGE_URL = 'https://chatgpt.com/backend-api/wham/usage'
const TAIL_BYTES = 256 * 1024
/** how many day-directories to scan backwards for a usable token_count line */
const MAX_DAY_DIRS = 3

function codexHome(): string {
  return process.env.CODEX_HOME || join(homedir(), '.codex')
}

interface CodexAuth {
  accessToken: string
  accountId?: string
}

async function readCodexAuth(): Promise<CodexAuth | null> {
  try {
    const raw = await readFile(join(codexHome(), 'auth.json'), 'utf8')
    const tokens = (JSON.parse(raw) as { tokens?: Record<string, unknown> }).tokens
    if (!tokens || typeof tokens.access_token !== 'string') return null
    return {
      accessToken: tokens.access_token,
      accountId: typeof tokens.account_id === 'string' ? tokens.account_id : undefined
    }
  } catch {
    return null
  }
}

function stale(
  prev: ProviderUsage | undefined,
  detail: string,
  overrides: Partial<ProviderUsage> = {}
): ProviderUsage {
  return {
    provider: 'codex',
    status: 'stale',
    windows: prev?.windows ?? [],
    plan: prev?.plan,
    fetchedAt: prev?.fetchedAt ?? new Date().toISOString(),
    detail,
    source: prev?.source,
    ...overrides
  }
}

// --- live API --------------------------------------------------------------

interface ApiWindow {
  used_percent?: unknown
  reset_at?: unknown
}

function apiWindow(label: string, w: unknown): UsageWindow | null {
  if (!w || typeof w !== 'object') return null
  const { used_percent: usedPercent, reset_at: resetAt } = w as ApiWindow
  if (typeof usedPercent !== 'number') return null
  return {
    label,
    percent: clampPercent(usedPercent),
    resetsAt: typeof resetAt === 'number' ? epochSecondsToIso(resetAt) : undefined
  }
}

async function fetchFromApi(auth: CodexAuth): Promise<ProviderUsage | null> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${auth.accessToken}`,
    Accept: 'application/json'
  }
  if (auth.accountId) headers['ChatGPT-Account-Id'] = auth.accountId

  const res = await fetch(USAGE_URL, { headers, signal: AbortSignal.timeout(10_000) })
  if (!res.ok) return null
  const body = (await res.json()) as {
    plan_type?: unknown
    rate_limit?: { primary_window?: unknown; secondary_window?: unknown }
  }
  const windows: UsageWindow[] = []
  const fiveHour = apiWindow('5h', body.rate_limit?.primary_window)
  if (fiveHour) windows.push(fiveHour)
  const week = apiWindow('wk', body.rate_limit?.secondary_window)
  if (week) windows.push(week)
  if (windows.length === 0) return null
  return {
    provider: 'codex',
    status: 'ok',
    windows,
    plan: typeof body.plan_type === 'string' ? body.plan_type : undefined,
    fetchedAt: new Date().toISOString(),
    source: 'api'
  }
}

// --- session-log fallback ----------------------------------------------------

async function numericDirsDesc(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir)
    return entries.filter((e) => /^\d+$/.test(e)).sort((a, b) => Number(b) - Number(a))
  } catch {
    return []
  }
}

/** Newest rollout-*.jsonl files, walking sessions/YYYY/MM/DD backwards. */
async function newestRolloutFiles(): Promise<string[]> {
  const sessions = join(codexHome(), 'sessions')
  const found: string[] = []
  for (const year of await numericDirsDesc(sessions)) {
    for (const month of await numericDirsDesc(join(sessions, year))) {
      for (const day of await numericDirsDesc(join(sessions, year, month))) {
        const dayDir = join(sessions, year, month, day)
        let files: string[]
        try {
          files = (await readdir(dayDir)).filter(
            (f) => f.startsWith('rollout-') && f.endsWith('.jsonl')
          )
        } catch {
          continue
        }
        if (files.length === 0) continue
        const withMtime = await Promise.all(
          files.map(async (f) => {
            const path = join(dayDir, f)
            try {
              return { path, mtime: (await stat(path)).mtimeMs }
            } catch {
              return { path, mtime: 0 }
            }
          })
        )
        withMtime.sort((a, b) => b.mtime - a.mtime)
        found.push(...withMtime.map((f) => f.path))
        if (found.length >= MAX_DAY_DIRS) return found
      }
    }
  }
  return found
}

async function readTail(path: string): Promise<string> {
  const fh = await open(path, 'r')
  try {
    const { size } = await fh.stat()
    const start = Math.max(0, size - TAIL_BYTES)
    const buf = Buffer.alloc(size - start)
    await fh.read(buf, 0, buf.length, start)
    return buf.toString('utf8')
  } finally {
    await fh.close()
  }
}

interface LogWindow {
  used_percent?: unknown
  resets_at?: unknown
  resets_in_seconds?: unknown
}

function logWindow(label: string, w: unknown, recordTs?: string): UsageWindow | null {
  if (!w || typeof w !== 'object') return null
  const win = w as LogWindow
  if (typeof win.used_percent !== 'number') return null
  let resetsAt: string | undefined
  if (typeof win.resets_at === 'number') {
    resetsAt = epochSecondsToIso(win.resets_at)
  } else if (typeof win.resets_in_seconds === 'number' && recordTs) {
    // older codex versions emitted a relative delta from the record's timestamp
    const base = Date.parse(recordTs)
    if (Number.isFinite(base)) resetsAt = new Date(base + win.resets_in_seconds * 1000).toISOString()
  }
  return { label, percent: clampPercent(win.used_percent), resetsAt }
}

/** Last token_count line of the newest rollout file that has one. */
async function fetchFromSessionLog(): Promise<ProviderUsage | null> {
  for (const file of await newestRolloutFiles()) {
    let tail: string
    try {
      tail = await readTail(file)
    } catch {
      continue
    }
    const lines = tail.split('\n')
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i]
      if (!line.includes('"token_count"') || !line.includes('"rate_limits"')) continue
      try {
        const record = JSON.parse(line) as {
          timestamp?: unknown
          payload?: {
            type?: unknown
            rate_limits?: { primary?: unknown; secondary?: unknown; plan_type?: unknown }
          }
        }
        if (record.payload?.type !== 'token_count') continue
        const limits = record.payload.rate_limits
        if (!limits) continue
        const ts = typeof record.timestamp === 'string' ? record.timestamp : undefined
        const windows: UsageWindow[] = []
        const fiveHour = logWindow('5h', limits.primary, ts)
        if (fiveHour) windows.push(fiveHour)
        const week = logWindow('wk', limits.secondary, ts)
        if (week) windows.push(week)
        if (windows.length === 0) continue
        return {
          provider: 'codex',
          status: 'stale',
          windows,
          plan: typeof limits.plan_type === 'string' ? limits.plan_type : undefined,
          fetchedAt: ts ?? new Date().toISOString(),
          detail: 'showing last codex session data',
          source: 'session-log'
        }
      } catch {
        continue
      }
    }
  }
  return null
}

export async function fetchCodexUsage(prev?: ProviderUsage): Promise<UsageFetchResult> {
  if (usageDisabled('codex')) return { usage: null }
  const auth = await readCodexAuth()
  if (!auth) return { usage: null }

  try {
    const live = await fetchFromApi(auth)
    if (live) return { usage: live }
  } catch {
    // network failure or bad payload — fall through to the session log
  }

  const fromLog = await fetchFromSessionLog()
  if (fromLog) return { usage: fromLog }
  if (prev) return { usage: stale(prev, 'usage API unreachable — run codex to re-auth') }
  return { usage: null }
}
