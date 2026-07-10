import { useEffect, useRef, useState } from 'react'
import { marked } from 'marked'
import { DiagramLightbox, type LightboxDiagram } from './DiagramLightbox'

// unique ids across re-renders — mermaid.render requires a fresh DOM id per call
let mermaidSeq = 0

// single lazy import + initialize, shared by inline render and the lightbox
let mermaidPromise: Promise<typeof import('mermaid').default> | null = null
function getMermaid(): Promise<typeof import('mermaid').default> {
  mermaidPromise ??= import('mermaid').then(({ default: mermaid }) => {
    mermaid.initialize({
      startOnLoad: false,
      theme: 'dark',
      securityLevel: 'strict',
      fontFamily: 'var(--font-mono)'
    })
    return mermaid
  })
  return mermaidPromise
}

/**
 * Rendered markdown for the editor's "view" mode. ```mermaid fences are
 * replaced with rendered SVG diagrams; mermaid itself is lazy-loaded so plain
 * markdown files never pay for the ~2 MB bundle.
 */
export function MarkdownView({ source }: { source: string }): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const [lightbox, setLightbox] = useState<LightboxDiagram | null>(null)
  // bumped on every open request and on close — a slow mermaid render must
  // not reopen a lightbox the user already dismissed
  const openEpoch = useRef(0)

  useEffect(() => {
    const root = ref.current
    if (!root) return
    // the effect owns this subtree imperatively — React 19 re-applies
    // dangerouslySetInnerHTML on every re-render (it diffs the {__html} prop
    // by object identity), which would wipe the rendered diagrams each time
    // the lightbox opens or closes
    // (marked renders LOCAL workspace files; remote scripts are CSP-blocked)
    root.innerHTML = marked.parse(source) as string
    const blocks = Array.from(root.querySelectorAll<HTMLElement>('code.language-mermaid'))
    if (blocks.length === 0) return

    let cancelled = false
    void getMermaid().then(async (mermaid) => {
      for (const code of blocks) {
        const pre = code.closest('pre')
        const definition = code.textContent ?? ''
        const id = `mermaid-${mermaidSeq++}`
        try {
          const { svg } = await mermaid.render(id, definition)
          if (cancelled) return
          const host = document.createElement('div')
          host.className = 'mermaid-diagram'
          host.title = 'click to expand'
          host.dataset.definition = definition
          host.innerHTML = svg
          pre?.replaceWith(host)
        } catch (e) {
          // mermaid.render leaves an orphaned error node behind on failure
          document.getElementById(`d${id}`)?.remove()
          if (cancelled) return
          const msg = document.createElement('p')
          msg.className = 'mermaid-error'
          msg.textContent = `mermaid: ${e instanceof Error ? e.message : String(e)}`
          pre?.before(msg)
        }
      }
    })
    return () => {
      cancelled = true
    }
  }, [source])

  const openLightbox = (host: HTMLElement): void => {
    const definition = host.dataset.definition
    if (!definition) return
    const epoch = ++openEpoch.current
    // re-render from source with a fresh id instead of cloning the inline SVG:
    // a clone duplicates element ids, and removing it on close breaks the
    // inline diagram's url(#…) marker/clip-path references
    void getMermaid()
      .then(async (mermaid) => {
        const { svg } = await mermaid.render(`mermaid-${mermaidSeq++}`, definition)
        // parse with the HTML parser, not DOMParser XML mode — foreignObject
        // labels (<br> etc.) are HTML-serialized and not XML-well-formed
        const tpl = document.createElement('div')
        tpl.innerHTML = svg
        const el = tpl.querySelector('svg')
        if (!el) return
        const vb = el.viewBox.baseVal
        // natural (viewBox) size — the inline copy is constrained by
        // mermaid's max-width, the lightbox shouldn't be
        el.style.maxWidth = 'none'
        el.setAttribute('width', `${vb.width}`)
        el.setAttribute('height', `${vb.height}`)
        if (openEpoch.current !== epoch) return
        setLightbox({ svg: el.outerHTML, width: vb.width, height: vb.height })
      })
      .catch((e) => {
        // definition already rendered inline, so this is unexpected — don't
        // open, but leave a trace instead of failing silently
        console.error('mermaid lightbox render failed:', e)
      })
  }

  return (
    <>
      <div
        ref={ref}
        className="md-view h-full overflow-y-auto px-8 py-6"
        onClick={(e) => {
          const host = (e.target as HTMLElement).closest<HTMLElement>('.mermaid-diagram')
          if (host) openLightbox(host)
        }}
      />
      {lightbox && (
        <DiagramLightbox
          diagram={lightbox}
          onClose={() => {
            openEpoch.current++
            setLightbox(null)
          }}
        />
      )}
    </>
  )
}
