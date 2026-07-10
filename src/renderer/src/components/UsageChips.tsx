import { RefreshCw } from 'lucide-react'
import type { ProviderUsage, UsageState } from '@shared/types'
import { cn } from '@/lib/utils'

/**
 * Status-bar chips showing agent-CLI rate-limit usage: per provider an icon,
 * a mini bar of the tightest window, and "88% 5h · 91% wk · 84% Fable"
 * segments (percent USED, per the OAuth usage endpoints). Providers without
 * creds are absent from state and render nothing.
 */

type Tone = 'neutral' | 'warn' | 'danger'

function usageTone(percent: number): Tone {
  if (percent >= 90) return 'danger'
  if (percent >= 70) return 'warn'
  return 'neutral'
}

const TEXT_TONE: Record<Tone, string> = {
  neutral: 'text-muted-foreground',
  warn: 'text-amber-400',
  danger: 'text-destructive'
}

const BAR_TONE: Record<Tone, string> = {
  neutral: 'bg-emerald-500/70',
  warn: 'bg-amber-400',
  danger: 'bg-destructive'
}

const DAY_MS = 24 * 3600 * 1000

/** "15:00 (in 2h 10m)", with a weekday when the reset is more than a day out. */
function formatReset(iso: string): string {
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return iso
  const delta = t - Date.now()
  const when =
    delta > DAY_MS
      ? new Date(t).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })
      : new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  if (delta <= 0) return when
  const rel =
    delta > DAY_MS
      ? `${Math.floor(delta / DAY_MS)}d ${Math.floor((delta % DAY_MS) / 3600e3)}h`
      : delta > 3600e3
        ? `${Math.floor(delta / 3600e3)}h ${Math.floor((delta % 3600e3) / 60e3)}m`
        : `${Math.max(1, Math.round(delta / 60e3))}m`
  return `${when} (in ${rel})`
}

function tooltip(usage: ProviderUsage): string {
  const name = usage.provider === 'claude' ? 'Claude Code' : 'Codex'
  const lines = [
    `${name} usage${usage.plan ? ` — ${usage.plan}` : ''}`,
    ...usage.windows.map(
      (w) =>
        `${w.label}: ${w.percent}% used${w.resetsAt ? ` — resets ${formatReset(w.resetsAt)}` : ''}`
    )
  ]
  if (usage.source === 'session-log') lines.push('source: last codex session log')
  if (usage.detail) lines.push(usage.detail)
  lines.push(`updated ${new Date(usage.fetchedAt).toLocaleTimeString()}`)
  return lines.join('\n')
}

function ClaudeGlyph(): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      width="11"
      height="11"
      fill="currentColor"
      className="shrink-0 text-[#d97757]"
      aria-hidden
    >
      <path d="M12 2c.6 3.4 1.4 5.5 2.7 6.7C16 10 18.2 10.9 22 12c-3.8 1.1-6 2-7.3 3.3C13.4 16.5 12.6 18.6 12 22c-.6-3.4-1.4-5.5-2.7-6.7C8 14 5.8 13.1 2 12c3.8-1.1 6-2 7.3-3.3C10.6 7.5 11.4 5.4 12 2z" />
    </svg>
  )
}

function CodexGlyph(): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      width="11"
      height="11"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      className="shrink-0 text-foreground/80"
      aria-hidden
    >
      <path d="M12 2.8l8 4.6v9.2l-8 4.6-8-4.6V7.4z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  )
}

function ProviderChip({ usage }: { usage: ProviderUsage }): React.JSX.Element {
  const worst = Math.max(0, ...usage.windows.map((w) => w.percent))
  return (
    <span
      className={cn('flex items-center gap-1.5', usage.status !== 'ok' && 'opacity-60')}
      title={tooltip(usage)}
    >
      {usage.provider === 'claude' ? <ClaudeGlyph /> : <CodexGlyph />}
      {usage.windows.length === 0 ? (
        <span>—</span>
      ) : (
        <>
          <span className="h-1 w-8 shrink-0 overflow-hidden rounded-full bg-accent">
            <span
              className={cn('block h-full rounded-full', BAR_TONE[usageTone(worst)])}
              style={{ width: `${worst}%` }}
            />
          </span>
          {usage.windows.map((w, i) => (
            <span key={w.label} className="flex items-center gap-1.5 whitespace-nowrap">
              {i > 0 && <span className="text-muted-foreground/50">·</span>}
              <span className={TEXT_TONE[usageTone(w.percent)]}>
                {w.percent}% {w.label}
              </span>
            </span>
          ))}
        </>
      )}
    </span>
  )
}

export function UsageChips({ usage }: { usage: UsageState }): React.JSX.Element | null {
  const providers = [usage.providers.claude, usage.providers.codex].filter(
    (p): p is ProviderUsage => p !== undefined
  )
  if (providers.length === 0) return null
  return (
    <span className="flex items-center gap-3">
      {providers.map((p) => (
        <ProviderChip key={p.provider} usage={p} />
      ))}
      <button
        className={cn(
          'rounded px-1 hover:bg-accent hover:text-foreground',
          usage.refreshing && 'animate-spin'
        )}
        disabled={usage.refreshing}
        title="Refresh usage limits"
        onClick={() => void window.gris.invoke('usage:refresh', undefined)}
      >
        <RefreshCw size={11} />
      </button>
    </span>
  )
}
