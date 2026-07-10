/**
 * Shared helpers for the usage adapters. Both endpoints are private/undocumented,
 * so every field access downstream is guarded — parse failures degrade to
 * stale/hidden chips, never a crash.
 */

/** GRIS_USAGE_DISABLE=claude,codex|all hides providers — the documented way to
 *  simulate "CLI not installed" in tests. */
export function usageDisabled(provider: 'claude' | 'codex'): boolean {
  const raw = process.env.GRIS_USAGE_DISABLE
  if (!raw) return false
  const parts = raw.split(',').map((s) => s.trim().toLowerCase())
  return parts.includes('all') || parts.includes(provider)
}

export function clampPercent(n: number): number {
  return Math.min(100, Math.max(0, Math.round(n)))
}

export function epochSecondsToIso(sec: number): string | undefined {
  if (!Number.isFinite(sec) || sec <= 0) return undefined
  return new Date(sec * 1000).toISOString()
}

/** Result of one provider poll. `usage: null` = hide the chip (not installed /
 *  no creds). `retryAfterMs` set = the API said 429; don't call again sooner. */
export interface UsageFetchResult {
  usage: import('@shared/types').ProviderUsage | null
  retryAfterMs?: number
}
