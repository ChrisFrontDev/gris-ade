import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { ProviderUsage, UsageWindow } from '@shared/types'
import { clampPercent, usageDisabled, type UsageFetchResult } from './common'

/**
 * Claude Code usage limits, read the same way status tools (CCometixLine,
 * CodexBar) do: the CLI's OAuth token from the macOS Keychain (file fallback
 * elsewhere), then GET api.anthropic.com/api/oauth/usage.
 *
 * We never refresh tokens ourselves — refresh tokens rotate, so a background
 * refresh would invalidate the CLI's copy. Expired token → stale chip until
 * the user runs `claude` again.
 */

const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage'
const KEYCHAIN_SERVICE = 'Claude Code-credentials'
// without a claude-code UA the API routes us into an aggressively limited bucket
const FALLBACK_VERSION = '2.1.0'

const execFileP = promisify(execFile)

interface ClaudeCreds {
  accessToken: string
  expiresAt?: number
  subscriptionType?: string
}

async function readCredsRaw(): Promise<string | null> {
  if (process.platform === 'darwin') {
    try {
      const { stdout } = await execFileP(
        'security',
        ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-w'],
        { timeout: 5000 }
      )
      if (stdout.trim()) return stdout
    } catch {
      // no keychain item (or locked) — fall through to the file locations
    }
  }
  for (const dir of [process.env.CLAUDE_CONFIG_DIR, join(homedir(), '.claude')]) {
    if (!dir) continue
    try {
      return await readFile(join(dir, '.credentials.json'), 'utf8')
    } catch {
      continue
    }
  }
  return null
}

/** Re-read every poll: interactive `claude` runs rotate the token underneath us. */
async function readClaudeCreds(): Promise<ClaudeCreds | null> {
  const raw = await readCredsRaw()
  if (!raw) return null
  try {
    const oauth = (JSON.parse(raw) as { claudeAiOauth?: Record<string, unknown> }).claudeAiOauth
    if (!oauth || typeof oauth.accessToken !== 'string') return null
    return {
      accessToken: oauth.accessToken,
      expiresAt: typeof oauth.expiresAt === 'number' ? oauth.expiresAt : undefined,
      subscriptionType:
        typeof oauth.subscriptionType === 'string' ? oauth.subscriptionType : undefined
    }
  } catch {
    return null
  }
}

let uaPromise: Promise<string> | null = null

/** `claude --version` once per app run; packaged apps launched from Finder get a
 *  minimal PATH, so a fallback constant keeps the header valid either way. */
function claudeUserAgent(): Promise<string> {
  uaPromise ??= execFileP('claude', ['--version'], { timeout: 5000 })
    .then(({ stdout }) => {
      const version = stdout.match(/(\d+\.\d+\.\d+)/)?.[1]
      return `claude-code/${version ?? FALLBACK_VERSION}`
    })
    .catch(() => `claude-code/${FALLBACK_VERSION}`)
  return uaPromise
}

function stale(prev: ProviderUsage | undefined, detail: string, plan?: string): ProviderUsage {
  return {
    provider: 'claude',
    status: 'stale',
    windows: prev?.windows ?? [],
    plan: plan ?? prev?.plan,
    fetchedAt: prev?.fetchedAt ?? new Date().toISOString(),
    detail,
    source: prev?.source
  }
}

interface Bucket {
  utilization?: unknown
  resets_at?: unknown
}

function bucketWindow(label: string, bucket: unknown): UsageWindow | null {
  if (!bucket || typeof bucket !== 'object') return null
  const { utilization, resets_at: resetsAt } = bucket as Bucket
  if (typeof utilization !== 'number') return null
  return {
    label,
    percent: clampPercent(utilization),
    resetsAt: typeof resetsAt === 'string' ? resetsAt : undefined
  }
}

interface ScopedLimit {
  kind?: unknown
  is_active?: unknown
  percent?: unknown
  resets_at?: unknown
  scope?: { model?: { display_name?: unknown } }
}

/** The model-scoped weekly window ("84% Fable"): prefer the newer `limits[]`
 *  shape, fall back to the legacy seven_day_opus / seven_day_sonnet buckets.
 *  is_active only marks the currently binding limit — inactive scoped limits
 *  still carry real usage, so we take one of those over nothing. */
function modelWindow(body: Record<string, unknown>): UsageWindow | null {
  let inactive: UsageWindow | null = null
  if (Array.isArray(body.limits)) {
    for (const raw of body.limits) {
      if (!raw || typeof raw !== 'object') continue
      const entry = raw as ScopedLimit
      if (entry.kind !== 'weekly_scoped' || typeof entry.percent !== 'number') continue
      const name = entry.scope?.model?.display_name
      if (typeof name !== 'string' || !name) continue
      const window: UsageWindow = {
        label: name,
        percent: clampPercent(entry.percent),
        resetsAt: typeof entry.resets_at === 'string' ? entry.resets_at : undefined
      }
      if (entry.is_active === true) return window
      inactive ??= window
    }
  }
  return (
    inactive ??
    bucketWindow('Opus', body.seven_day_opus) ??
    bucketWindow('Sonnet', body.seven_day_sonnet)
  )
}

function parseWindows(body: unknown): UsageWindow[] {
  if (!body || typeof body !== 'object') return []
  const b = body as Record<string, unknown>
  const windows: UsageWindow[] = []
  const fiveHour = bucketWindow('5h', b.five_hour)
  if (fiveHour) windows.push(fiveHour)
  const week = bucketWindow('wk', b.seven_day)
  if (week) windows.push(week)
  const model = modelWindow(b)
  if (model) windows.push(model)
  return windows
}

export async function fetchClaudeUsage(prev?: ProviderUsage): Promise<UsageFetchResult> {
  if (usageDisabled('claude')) return { usage: null }
  const creds = await readClaudeCreds()
  if (!creds) return { usage: null }
  const plan = creds.subscriptionType

  if (creds.expiresAt !== undefined && creds.expiresAt <= Date.now()) {
    return { usage: stale(prev, 'token expired — run claude to re-auth', plan) }
  }

  let res: Response
  try {
    res = await fetch(USAGE_URL, {
      headers: {
        Authorization: `Bearer ${creds.accessToken}`,
        'anthropic-beta': 'oauth-2025-04-20',
        Accept: 'application/json',
        'User-Agent': await claudeUserAgent()
      },
      signal: AbortSignal.timeout(10_000)
    })
  } catch {
    return { usage: stale(prev, 'offline — could not reach api.anthropic.com', plan) }
  }

  if (res.status === 429) {
    const retryAfter = Number(res.headers.get('retry-after'))
    const retryAfterMs =
      (Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 60) * 1000
    return { usage: stale(prev, 'rate limited by usage API', plan), retryAfterMs }
  }
  if (res.status === 401 || res.status === 403) {
    return { usage: stale(prev, 'auth rejected — run claude to re-auth', plan) }
  }
  if (!res.ok) return { usage: stale(prev, `usage API returned ${res.status}`, plan) }

  let body: unknown
  try {
    body = await res.json()
  } catch {
    return { usage: stale(prev, 'unparseable usage response', plan) }
  }

  return {
    usage: {
      provider: 'claude',
      status: 'ok',
      windows: parseWindows(body),
      plan,
      fetchedAt: new Date().toISOString()
    }
  }
}
