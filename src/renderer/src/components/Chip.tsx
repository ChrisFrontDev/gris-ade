import { cn } from '@/lib/utils'

/**
 * The one status-chip primitive. Every inline state label (READY, DIRTY,
 * ADVISORY, ROOT, …) renders through this so tone stays consistent:
 * ok = healthy/ready · pending = in flight, waiting · danger = broken/blocked
 * · neutral = descriptive, no judgement.
 */
const VARIANTS = {
  ok: 'bg-emerald-500/15 text-emerald-400',
  pending: 'bg-amber-500/15 text-amber-400',
  danger: 'bg-destructive/15 text-destructive',
  neutral: 'bg-accent text-muted-foreground'
} as const

export type ChipVariant = keyof typeof VARIANTS

export function Chip({
  variant = 'neutral',
  className,
  title,
  children
}: {
  variant?: ChipVariant
  className?: string
  title?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <span
      className={cn(
        'inline-block shrink-0 rounded px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wide',
        VARIANTS[variant],
        className
      )}
      title={title}
    >
      {children}
    </span>
  )
}
