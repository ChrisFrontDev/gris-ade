/// <reference types="vite/client" />

import type { GrisBridge } from '@shared/ipc'

declare global {
  interface Window {
    gris: GrisBridge
  }

  namespace React {
    namespace JSX {
      interface IntrinsicElements {
        /** Electron webview guest (enabled via webviewTag in windows.ts) */
        webview: React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement> & {
          src?: string
          allowpopups?: boolean
        }
      }
    }
  }
}

export {}
