import { contextBridge, ipcRenderer } from 'electron'
import type { GrisBridge } from '@shared/ipc'
import { ALLOWED_INVOKE_PREFIXES, PUSH } from '@shared/ipc'

/**
 * The only surface the renderer gets. Channels are validated against the
 * shared contract so a compromised renderer cannot reach arbitrary IPC.
 */

const pushChannels = new Set<string>(Object.values(PUSH))

function assertInvokeAllowed(channel: string): void {
  if (!ALLOWED_INVOKE_PREFIXES.some((prefix) => channel.startsWith(prefix))) {
    throw new Error(`Blocked IPC invoke channel: ${channel}`)
  }
}

const bridge: GrisBridge = {
  invoke(channel, payload) {
    assertInvokeAllowed(channel)
    return ipcRenderer.invoke(channel, payload)
  },
  on(channel, listener) {
    if (!pushChannels.has(channel)) {
      throw new Error(`Blocked IPC push channel: ${channel}`)
    }
    const wrapped = (_event: Electron.IpcRendererEvent, payload: unknown): void =>
      listener(payload as Parameters<typeof listener>[0])
    ipcRenderer.on(channel, wrapped)
    return () => ipcRenderer.removeListener(channel, wrapped)
  }
}

contextBridge.exposeInMainWorld('gris', bridge)
