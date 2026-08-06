import { ArrowRight } from 'lucide-react'
import { repoColor } from '@/lib/repoHue'
import {
  attentionChipVariant,
  attentionKindLabel,
  type AttentionKind
} from '@/lib/missionControl'
import { Chip } from './Chip'

/**
 * The one attention row — Harbor's grammar (pod dot → title → detail → kind
 * chip → arrow) shared by Fleet and Harbor so both zoom levels speak the
 * same language. Clickable rows route; static rows (no destination) render
 * without the arrow.
 */
export function AttentionRow({
  kind,
  title,
  detail,
  repoName,
  tooltip,
  onClick,
  trailing
}: {
  kind: AttentionKind
  title: string
  detail?: string
  /** pod-marker dot when the item belongs to one repo */
  repoName?: string
  tooltip?: string
  onClick?: () => void
  /** replaces the arrow for action rows (e.g. approve) */
  trailing?: React.ReactNode
}): React.JSX.Element {
  const chip = <Chip variant={attentionChipVariant(kind)}>{attentionKindLabel(kind)}</Chip>
  const content = (
    <>
      {repoName && (
        <span
          className="h-2 w-2 shrink-0 rounded-full"
          style={{ background: repoColor(repoName) }}
        />
      )}
      {chip}
      <span className="truncate font-medium" title={tooltip ?? title}>
        {title}
      </span>
      {detail && (
        <span className="truncate text-muted-foreground" title={detail}>
          {detail}
        </span>
      )}
      <span className="ml-auto flex shrink-0 items-center gap-1.5">
        {trailing ??
          (onClick ? <ArrowRight size={11} className="text-muted-foreground" /> : null)}
      </span>
    </>
  )
  if (onClick) {
    return (
      <button
        className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs hover:bg-accent"
        title={tooltip}
        onClick={onClick}
      >
        {content}
      </button>
    )
  }
  return (
    <div className="flex items-center gap-2 rounded px-2 py-1 text-xs" title={tooltip}>
      {content}
    </div>
  )
}
