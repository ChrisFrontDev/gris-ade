/// <reference types="vite/client" />

import type { GrisBridge } from '@shared/ipc'

declare global {
  interface Window {
    gris: GrisBridge
  }
}

export {}
