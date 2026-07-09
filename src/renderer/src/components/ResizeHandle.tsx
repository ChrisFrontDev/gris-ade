import { useRef } from 'react'
import { cn } from '@/lib/utils'

/**
 * Vertical drag handle between panels. Pointer capture keeps the drag
 * alive even over iframes/webviews/xterm, which would otherwise swallow
 * mousemove; an invisible 6px hit area straddles the 1px border.
 * `edge` is which panel edge this handle sits on: 'right' of the left
 * sidebar (width grows with +dx) or 'left' of the right panel (−dx).
 */
export function ResizeHandle({
  edge,
  width,
  onResize
}: {
  edge: 'left' | 'right'
  /** the controlled panel's current width */
  width: number
  onResize: (width: number) => void
}): React.JSX.Element {
  const drag = useRef<{ startX: number; startWidth: number } | null>(null)

  return (
    <div
      className={cn(
        'group relative z-10 -mx-[3px] w-[6px] shrink-0 cursor-col-resize',
        'touch-none select-none'
      )}
      onPointerDown={(e) => {
        drag.current = { startX: e.clientX, startWidth: width }
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        if (!drag.current) return
        const dx = e.clientX - drag.current.startX
        onResize(drag.current.startWidth + (edge === 'right' ? dx : -dx))
      }}
      onPointerUp={(e) => {
        drag.current = null
        e.currentTarget.releasePointerCapture(e.pointerId)
      }}
      onPointerCancel={() => {
        drag.current = null
      }}
    >
      <div className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-transparent transition-colors group-hover:bg-primary/60 group-active:bg-primary" />
    </div>
  )
}
