import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, RefreshCw } from 'lucide-react'
import { setBrowserLabel } from '../uiStore'

type WebviewElement = HTMLElement & {
  src: string
  canGoBack(): boolean
  canGoForward(): boolean
  goBack(): void
  goForward(): void
  reload(): void
  getURL(): string
  loadURL(url: string): Promise<void>
  openDevTools(): void
  closeDevTools(): void
  isDevToolsOpened(): boolean
}

export function normalizeUrl(input: string): string {
  const trimmed = input.trim()
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  if (/^localhost(:\d+)?([/?#]|$)/i.test(trimmed) || /^127\.0\.0\.1/.test(trimmed)) {
    return `http://${trimmed}`
  }
  return `https://${trimmed}`
}

/** Embedded browser tab (cmux/Orca-style) backed by an Electron webview —
 *  an isolated guest page with its own session, no node access. */
export function BrowserTab({ tabId, initialUrl }: { tabId: string; initialUrl: string }): React.JSX.Element {
  const webviewRef = useRef<WebviewElement | null>(null)
  const [address, setAddress] = useState(initialUrl)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    const webview = webviewRef.current
    if (!webview) return
    const onNavigate = (): void => {
      const url = webview.getURL()
      setAddress(url)
      try {
        setBrowserLabel(tabId, new URL(url).host || url)
      } catch {
        setBrowserLabel(tabId, url)
      }
    }
    const onTitle = (e: Event): void => {
      const title = (e as Event & { title?: string }).title
      if (title) setBrowserLabel(tabId, title)
    }
    const onStart = (): void => setLoading(true)
    const onStop = (): void => setLoading(false)

    webview.addEventListener('did-navigate', onNavigate)
    webview.addEventListener('did-navigate-in-page', onNavigate)
    webview.addEventListener('page-title-updated', onTitle)
    webview.addEventListener('did-start-loading', onStart)
    webview.addEventListener('did-stop-loading', onStop)
    return () => {
      webview.removeEventListener('did-navigate', onNavigate)
      webview.removeEventListener('did-navigate-in-page', onNavigate)
      webview.removeEventListener('page-title-updated', onTitle)
      webview.removeEventListener('did-start-loading', onStart)
      webview.removeEventListener('did-stop-loading', onStop)
    }
  }, [tabId])

  function go(): void {
    const url = normalizeUrl(address)
    setAddress(url)
    void webviewRef.current?.loadURL(url)
  }

  return (
    <div className="flex h-full flex-col bg-term">
      <div className="flex h-9 shrink-0 items-center gap-1.5 border-b border-border px-2">
        <button
          className="rounded px-1.5 py-0.5 font-mono text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
          onClick={() => webviewRef.current?.canGoBack() && webviewRef.current.goBack()}
        >
          <ArrowLeft size={13} />
        </button>
        <button
          className="rounded px-1.5 py-0.5 font-mono text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
          onClick={() => webviewRef.current?.canGoForward() && webviewRef.current.goForward()}
        >
          <ArrowRight size={13} />
        </button>
        <button
          className="rounded px-1.5 py-0.5 font-mono text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
          onClick={() => webviewRef.current?.reload()}
        >
          <RefreshCw size={13} className={loading ? 'animate-spin' : undefined} />
        </button>
        <input
          className="min-w-0 flex-1 rounded-md border border-input bg-background/60 px-2.5 py-1 font-mono text-xs"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') go()
          }}
          spellCheck={false}
        />
        <button
          className="rounded px-1.5 py-0.5 font-mono text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
          title="Toggle DevTools for this page"
          onClick={() => {
            const webview = webviewRef.current
            if (!webview) return
            if (webview.isDevToolsOpened()) webview.closeDevTools()
            else webview.openDevTools()
          }}
        >
          {'{ }'}
        </button>
      </div>
      {/* boolean attributes like allowpopups are enabled by PRESENCE — omit to keep popups off */}
      <webview ref={webviewRef} src={initialUrl} className="min-h-0 flex-1" />
    </div>
  )
}
