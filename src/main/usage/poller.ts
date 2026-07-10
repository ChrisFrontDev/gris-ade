import type { ProviderUsage, UsageState } from '@shared/types'
import { getState, update } from '../store'
import { fetchClaudeUsage } from './claude'
import { fetchCodexUsage } from './codex'
import type { UsageFetchResult } from './common'

/**
 * Polls both agent-CLI usage adapters and writes the snapshot into
 * AppState.usage, riding the existing full-state broadcast. A self-rescheduling
 * setTimeout chain (not setInterval) lets 429 Retry-After stretch a provider's
 * next attempt without extra machinery. update() also pings persistence, so a
 * cycle only writes when the numbers materially changed (fetchedAt excluded).
 */

const POLL_MS = 150_000

type Provider = 'claude' | 'codex'

let timer: NodeJS.Timeout | null = null
let inFlight: Promise<void> | null = null
/** per-provider 429 gate: no API attempt before this epoch-ms */
const nextAllowedAt: Record<Provider, number> = { claude: 0, codex: 0 }

export function startUsagePoller(): void {
  void runOnce()
}

/** Manual refresh (usage:refresh). The refreshing flag broadcasts unconditionally
 *  so the button can spin; the 429 gate still applies. */
export async function refreshUsage(): Promise<void> {
  if (inFlight) return inFlight
  update((draft) => {
    draft.usage.refreshing = true
  })
  try {
    await runOnce()
  } finally {
    update((draft) => {
      draft.usage.refreshing = false
    })
  }
}

async function runOnce(): Promise<void> {
  if (inFlight) return inFlight
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
  inFlight = cycle()
    .catch(() => undefined)
    .finally(() => {
      inFlight = null
      timer = setTimeout(() => void runOnce(), POLL_MS)
    })
  return inFlight
}

async function cycle(): Promise<void> {
  const prev = getState().usage.providers
  const providers: UsageState['providers'] = {}

  const results = await Promise.allSettled([
    poll('claude', prev.claude, fetchClaudeUsage),
    poll('codex', prev.codex, fetchCodexUsage)
  ])
  const [claude, codex] = results.map((r, i) =>
    r.status === 'fulfilled' ? r.value : keepPrevious(i === 0 ? prev.claude : prev.codex)
  )
  if (claude) providers.claude = claude
  if (codex) providers.codex = codex

  if (materialized(providers) === materialized(prev)) return
  update((draft) => {
    draft.usage.providers = providers
  })
}

async function poll(
  provider: Provider,
  prev: ProviderUsage | undefined,
  fetcher: (prev?: ProviderUsage) => Promise<UsageFetchResult>
): Promise<ProviderUsage | undefined> {
  if (Date.now() < nextAllowedAt[provider]) return prev
  const { usage, retryAfterMs } = await fetcher(prev)
  if (retryAfterMs) nextAllowedAt[provider] = Date.now() + retryAfterMs
  return usage ?? undefined
}

function keepPrevious(prev: ProviderUsage | undefined): ProviderUsage | undefined {
  return prev && { ...prev, status: 'stale', detail: prev.detail ?? 'usage poll failed' }
}

/** Comparison key that ignores fetchedAt, so an unchanged poll doesn't
 *  broadcast full AppState or schedule a persistence write. */
function materialized(providers: UsageState['providers']): string {
  return JSON.stringify(
    Object.entries(providers).map(([k, v]) => [k, v && { ...v, fetchedAt: undefined }])
  )
}
