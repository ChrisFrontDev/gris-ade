import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react'

const MIN_SCALE = 0.2
const MAX_SCALE = 8

export interface LightboxDiagram {
  svg: string
  width: number
  height: number
}

/**
 * Fullscreen pan/zoom viewer for a rendered mermaid SVG. Wheel zooms toward
 * the cursor, drag pans, Esc or ✕ closes. Opens at natural size, or scaled
 * down to fit the viewport when the diagram is larger.
 */
export function DiagramLightbox({
  diagram,
  onClose
}: {
  diagram: LightboxDiagram
  onClose: () => void
}): React.JSX.Element {
  const fitScale =
    Math.min(
      1,
      (window.innerWidth * 0.9) / diagram.width,
      (window.innerHeight * 0.9) / diagram.height
    ) || 1 // zero/NaN (degenerate viewport or diagram size) → open at 100%
  const [view, setView] = useState({ x: 0, y: 0, scale: fitScale })
  const overlayRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{ px: number; py: number; moved: boolean } | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  // keep the point under the cursor fixed while scaling
  const zoomAt = useCallback((cx: number, cy: number, factor: number): void => {
    setView((v) => {
      const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, v.scale * factor))
      const f = scale / v.scale
      const ox = cx - window.innerWidth / 2
      const oy = cy - window.innerHeight / 2
      return { scale, x: ox - (ox - v.x) * f, y: oy - (oy - v.y) * f }
    })
  }, [])

  // native listener: React wheel events are passive, so preventDefault there
  // can't stop the page from scrolling/pinch-zooming under the overlay
  useEffect(() => {
    const el = overlayRef.current
    if (!el) return
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault()
      zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.15 : 1 / 1.15)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoomAt])

  const zoomCentered = (factor: number): void =>
    zoomAt(window.innerWidth / 2, window.innerHeight / 2, factor)

  const controls: { title: string; icon: React.JSX.Element; onClick: () => void }[] = [
    { title: 'zoom out', icon: <ZoomOut size={14} />, onClick: () => zoomCentered(1 / 1.3) },
    { title: 'zoom in', icon: <ZoomIn size={14} />, onClick: () => zoomCentered(1.3) },
    {
      title: 'reset',
      icon: <RotateCcw size={14} />,
      onClick: () => setView({ x: 0, y: 0, scale: fitScale })
    },
    { title: 'close (esc)', icon: <X size={14} />, onClick: onClose }
  ]

  return createPortal(
    <div
      ref={overlayRef}
      className="fixed inset-0 z-50 flex select-none items-center justify-center overflow-hidden bg-black/85"
      style={{ cursor: dragRef.current ? 'grabbing' : 'grab' }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        dragRef.current = { px: e.clientX, py: e.clientY, moved: false }
      }}
      onPointerMove={(e) => {
        const drag = dragRef.current
        if (!drag) return
        const dx = e.clientX - drag.px
        const dy = e.clientY - drag.py
        dragRef.current = { px: e.clientX, py: e.clientY, moved: true }
        setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }))
      }}
      onPointerUp={() => {
        dragRef.current = null
      }}
    >
      <div
        className="diagram-lightbox-content"
        style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}
        // svg comes from mermaid.render (DOMPurify-sanitized, securityLevel strict)
        dangerouslySetInnerHTML={{ __html: diagram.svg }}
      />
      <div
        className="absolute right-4 top-4 flex cursor-default items-center gap-0.5 rounded-md border border-border bg-term p-1"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <span className="w-12 text-center font-mono text-[11px] text-muted-foreground">
          {Math.round(view.scale * 100)}%
        </span>
        {controls.map(({ title, icon, onClick }) => (
          <button
            key={title}
            className="rounded p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
            title={title}
            onClick={onClick}
          >
            {icon}
          </button>
        ))}
      </div>
    </div>,
    document.body
  )
}
